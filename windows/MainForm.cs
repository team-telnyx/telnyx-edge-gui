// The app window: shows the panel in WebView2 and answers the page's requests
// for saved sign-ins. Saved keys never reach the page: the app signs in itself
// and hands the session cookie to WebView2.

using System.Diagnostics;
using System.Net.Http.Json;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace TelnyxEdge;

sealed class MainForm : Form
{
    readonly PanelServer server = new();
    readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(0xfe, 0xfd, 0xf5) };
    /// The saved sign-in the current session came from, so "Delete vault" can forget it too.
    string? currentSavedId;

#if DEBUG
    const bool DebugBuild = true;
#else
    const bool DebugBuild = false;
#endif

    public MainForm()
    {
        Text = App.Name;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        MinimumSize = new Size(900, 560);
        Size = new Size(1320, 860);
        StartPosition = FormStartPosition.CenterScreen;
        Controls.Add(web);
        Load += async (_, _) => await StartAsync();
        FormClosed += (_, _) => server.Dispose();
        server.Died += code => BeginInvoke(() =>
        {
            MessageBox.Show(this, $"The panel server stopped (exit code {code}). {App.Name} will close; your profiles are safe.\n\nLog: {App.LogFile}", App.Name, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        });
    }

    async Task StartAsync()
    {
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(App.DataDir, "WebView2"));
            await web.EnsureCoreWebView2Async(env);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            Fail("The Microsoft Edge WebView2 Runtime is not installed. It comes with Windows 11; on other systems, install it from https://go.microsoft.com/fwlink/p/?LinkId=2124703 and open Telnyx Edge again.");
            return;
        }
        var core = web.CoreWebView2;
        var settings = core.Settings;
        settings.IsStatusBarEnabled = false;
        settings.AreDevToolsEnabled = DebugBuild;
        settings.AreHostObjectsAllowed = false;
        settings.IsGeneralAutofillEnabled = false;
        settings.IsPasswordAutosaveEnabled = false;
        if (!DebugBuild) core.ContextMenuRequested += OnContextMenuRequested;
        core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
        core.WebMessageReceived += OnWebMessage;
        core.NavigationStarting += OnNavigationStarting;
        core.NewWindowRequested += OnNewWindowRequested;
        core.DownloadStarting += OnDownloadStarting;
        try
        {
            await server.StartAsync();
            core.Navigate(server.Base.ToString());
        }
        catch (Exception ex) { Fail(ex.Message); }
    }

    void Fail(string message)
    {
        MessageBox.Show(this, message, $"{App.Name} can’t start", MessageBoxButtons.OK, MessageBoxIcon.Error);
        Close();
    }

    /// True only for the panel's own origin, http://127.0.0.1:<port>.
    bool IsPanel(string? uri) =>
        Uri.TryCreate(uri, UriKind.Absolute, out var u) && u.Scheme == Uri.UriSchemeHttp
        && u.Host == "127.0.0.1" && u.Port == server.Port && u.UserInfo.Length == 0;

    /// The panel's own downloads: its URLs, and blob: URLs its page made (blob:http://127.0.0.1:<port>/<uuid>), such as "Save as file".
    bool IsPanelDownload(string? uri) =>
        IsPanel(uri) || (uri is not null && uri.StartsWith("blob:", StringComparison.OrdinalIgnoreCase) && IsPanel(uri[5..]));

    // ---------- page bridge ----------

    /// Tells the page about something that happened outside it.
    void Notify(string evt, string text = "") =>
        web.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event = evt, text }));

    const int MaxMessageLength = 1_000_000;
    static readonly Regex SavedIdPattern = new("^[A-Za-z0-9_-]{1,64}$");

    async void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!IsPanel(e.Source)) return; // only the panel itself may use the bridge
        int id;
        string cmd;
        JsonDocument doc;
        try
        {
            var json = e.WebMessageAsJson;
            if (json.Length > MaxMessageLength) return;
            doc = JsonDocument.Parse(json);
        }
        catch { return; }
        using (doc)
        {
            var body = doc.RootElement;
            try
            {
                if (body.ValueKind != JsonValueKind.Object) return;
                id = body.GetProperty("id").GetInt32();
                cmd = body.GetProperty("cmd").GetString() ?? "";
            }
            catch { return; }

            object? value = null;
            string? error = null;
            try { value = await HandleAsync(cmd, body); }
            catch (Exception ex) { error = App.Redact(ex.Message); }
            web.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, value, error }));
        }
    }

    static string? Str(JsonElement body, string name, int maxLength) =>
        body.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String && v.GetString() is { } s
            ? (s.Length <= maxLength ? s : throw new ArgumentException($"The {name} is too long"))
            : null;

    static string? SavedId(JsonElement body) =>
        Str(body, "id", 64) is { } id && SavedIdPattern.IsMatch(id) ? id : null;

    /// A display name that fits Credential Manager's user name field.
    static string CleanName(string? name)
    {
        var n = new string((name ?? "").Where(c => !char.IsControl(c)).ToArray()).Trim();
        if (n.Length > 100) n = n[..100];
        return n.Length > 0 ? n : "Default";
    }

    async Task<object?> HandleAsync(string cmd, JsonElement body)
    {
        switch (cmd)
        {
            case "saved":
                return SavedSignIns.Load().Select(s => s.ForPage()).ToList();

            case "remember":
            {
                var key = Str(body, "apiKey", 512)?.Trim();
                if (string.IsNullOrEmpty(key) || key.Any(c => char.IsControl(c) || char.IsWhiteSpace(c))) throw new ArgumentException("Missing or invalid key");
                var name = CleanName(Str(body, "name", 1000));
                var saved = SavedSignIns.Load().FirstOrDefault(s => s.ApiKey == key)
                    ?? new SavedSignIn { Id = Guid.NewGuid().ToString("N"), ApiKey = key, AddedAt = SavedSignIns.Now() };
                saved.Name = name;
                saved.LastUsedAt = SavedSignIns.Now();
                SavedSignIns.Save(saved);
                currentSavedId = saved.Id;
                return true;
            }

            case "forget":
            {
                var id = SavedId(body) ?? throw new ArgumentException("Unknown saved sign-in");
                SavedSignIns.Delete(id);
                if (id == currentSavedId) currentSavedId = null;
                return true;
            }

            case "forgetCurrent":
                if (currentSavedId is not null) SavedSignIns.Delete(currentSavedId);
                currentSavedId = null;
                return true;

            case "signin":
            {
                var id = SavedId(body);
                var saved = SavedSignIns.Load().FirstOrDefault(s => id is not null && s.Id == id)
                    ?? throw new InvalidOperationException("That saved sign-in no longer exists");
                await SignInAsync(saved);
                return true;
            }

            case "copy":
            {
                var text = Str(body, "text", MaxMessageLength);
                if (string.IsNullOrEmpty(text)) Clipboard.Clear(); else Clipboard.SetText(text);
                return true;
            }

            default: // everything not listed above is refused
                throw new InvalidOperationException("Unknown command");
        }
    }

    /// Signs in with a saved key and gives the resulting session cookie to WebView2.
    async Task SignInAsync(SavedSignIn saved)
    {
        // Straight to loopback: no proxy may see the key, no redirects, no cookies.
        using var http = new HttpClient(new HttpClientHandler { UseCookies = false, UseProxy = false, AllowAutoRedirect = false });
        using var req = new HttpRequestMessage(HttpMethod.Post, new Uri(server.Base, "auth/login"))
        {
            Content = JsonContent.Create(new { apiKey = saved.ApiKey, profileName = saved.Name }),
        };
        req.Headers.Add("X-Panel", "1"); // no Origin header: the server treats that as a same-origin request
        using var res = await http.SendAsync(req);
        var json = await res.Content.ReadFromJsonAsync<JsonElement>();
        if (!res.IsSuccessStatusCode)
        {
            var msg = json.ValueKind == JsonValueKind.Object && json.TryGetProperty("error", out var err) ? err.GetString() : null;
            throw new InvalidOperationException(msg ?? $"Sign-in failed (HTTP {(int)res.StatusCode})");
        }

        var setCookie = res.Headers.TryGetValues("Set-Cookie", out var values) ? values.FirstOrDefault() : null;
        var pair = setCookie?.Split(';')[0].Split('=', 2);
        if (pair is not { Length: 2 }) throw new InvalidOperationException("The panel server did not start a session");
        var cm = web.CoreWebView2.CookieManager;
        var cookie = cm.CreateCookie(pair[0], pair[1], "127.0.0.1", "/");
        cookie.IsHttpOnly = true;
        cookie.SameSite = CoreWebView2CookieSameSiteKind.Strict;
        cm.AddOrUpdateCookie(cookie);

        // Keep the saved name in step with the sign-in profile, and remember when it was used.
        if (json.TryGetProperty("profiles", out var profiles))
        {
            foreach (var p in profiles.EnumerateArray())
            {
                if (p.TryGetProperty("login", out var login) && login.ValueKind == JsonValueKind.True && p.TryGetProperty("name", out var n))
                    saved.Name = n.ValueKind == JsonValueKind.String ? CleanName(n.GetString()) : saved.Name;
            }
        }
        saved.LastUsedAt = SavedSignIns.Now();
        SavedSignIns.Save(saved);
        currentSavedId = saved.Id;
    }

    // ---------- links and downloads ----------

    /// Only web links leave the app, in the default browser; anything else (file:, ms-*, custom schemes) is dropped.
    static void OpenExternally(string uri)
    {
        if (Uri.TryCreate(uri, UriKind.Absolute, out var u) && u.Scheme is "http" or "https" && u.Host.Length > 0)
            Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true });
    }

    // The window only ever shows the panel; other links open in the default browser.
    void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (IsPanel(e.Uri) || e.Uri == "about:blank") return;
        e.Cancel = true;
        // Only a link the user clicked leaves the app; a script redirect is just dropped.
        if (e.IsUserInitiated) OpenExternally(e.Uri);
    }

    // No new windows: a target=_blank link the user clicked goes to the default browser,
    // and a script's window.open is refused.
    void OnNewWindowRequested(object? sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        e.Handled = true;
        if (IsPanel(e.Uri)) web.CoreWebView2.Navigate(e.Uri);
        else if (e.IsUserInitiated) OpenExternally(e.Uri);
    }

    // Editing commands only: no Inspect, Save as, Print, Reload or "open link in new window".
    static readonly HashSet<string> MenuItemsKept = ["undo", "redo", "cut", "copy", "paste", "pasteAndMatchStyle", "selectAll", "emoji", "copyLinkLocation"];

    void OnContextMenuRequested(object? sender, CoreWebView2ContextMenuRequestedEventArgs e)
    {
        var items = e.MenuItems;
        for (var i = items.Count - 1; i >= 0; i--)
        {
            var keep = items[i].Kind == CoreWebView2ContextMenuItemKind.Separator
                ? i < items.Count - 1 && items[i + 1].Kind != CoreWebView2ContextMenuItemKind.Separator
                : MenuItemsKept.Contains(items[i].Name);
            if (!keep) items.RemoveAt(i);
        }
        while (items.Count > 0 && items[0].Kind == CoreWebView2ContextMenuItemKind.Separator) items.RemoveAt(0);
        if (items.Count == 0) e.Handled = true; // nothing left: show no menu
    }

    void OnDownloadStarting(object? sender, CoreWebView2DownloadStartingEventArgs e)
    {
        if (!IsPanelDownload(e.DownloadOperation.Uri)) { e.Cancel = true; return; } // only the panel's own exports and files
        var deferral = e.GetDeferral();
        // Show the dialog after this handler returns, so WebView2 isn't blocked inside its own event.
        BeginInvoke(() =>
        {
            using (deferral)
            {
                using var dlg = new SaveFileDialog
                {
                    FileName = Path.GetFileName(e.ResultFilePath),
                    InitialDirectory = Path.GetDirectoryName(e.ResultFilePath),
                    OverwritePrompt = true,
                };
                if (dlg.ShowDialog(this) != DialogResult.OK) { e.Cancel = true; return; }
                e.ResultFilePath = dlg.FileName;
                e.Handled = true; // no Edge download bubble; we say when it's done
                e.DownloadOperation.StateChanged += (_, _) =>
                {
                    if (e.DownloadOperation.State == CoreWebView2DownloadState.Completed) Notify("toast", "Download saved");
                    if (e.DownloadOperation.State == CoreWebView2DownloadState.Interrupted) Notify("toast", "Download failed");
                };
            }
        });
    }

    // ---------- window menu (Alt+Space, or right-click the title bar) ----------

    const int WM_SYSCOMMAND = 0x0112;
    const int MF_STRING = 0x0, MF_SEPARATOR = 0x800;
    const int ID_DATA = 0x1000, ID_FORGET = 0x1010, ID_ABOUT = 0x1020;

    [DllImport("user32.dll")] static extern IntPtr GetSystemMenu(IntPtr hWnd, bool revert);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool AppendMenu(IntPtr menu, int flags, int id, string? text);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        var menu = GetSystemMenu(Handle, false);
        AppendMenu(menu, MF_SEPARATOR, 0, null);
        AppendMenu(menu, MF_STRING, ID_DATA, "Show data folder");
        AppendMenu(menu, MF_STRING, ID_FORGET, "Forget all saved sign-ins…");
        AppendMenu(menu, MF_STRING, ID_ABOUT, $"About {App.Name}");
        // Dark title bar when Windows is in dark mode (Windows 11).
        var dark = App.SystemUsesDarkMode() ? 1 : 0;
        DwmSetWindowAttribute(Handle, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, ref dark, sizeof(int));
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WM_SYSCOMMAND)
        {
            switch ((int)m.WParam & 0xFFF0)
            {
                case ID_DATA: Process.Start(new ProcessStartInfo(App.DataDir) { UseShellExecute = true }); return;
                case ID_FORGET: ForgetAll(); return;
                case ID_ABOUT:
                    MessageBox.Show(this, $"{App.Name} {Application.ProductVersion.Split('+')[0]}\nControl panel for Telnyx Edge Compute.\n\nData: {App.DataDir}", $"About {App.Name}", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
            }
        }
        base.WndProc(ref m);
    }

    void ForgetAll()
    {
        var n = SavedSignIns.Load().Count;
        if (n == 0)
        {
            MessageBox.Show(this, "There are no saved sign-ins. Keys you choose to remember when signing in are kept in Windows Credential Manager.", App.Name);
            return;
        }
        var answer = MessageBox.Show(this,
            $"Forget {n} saved sign-in{(n == 1 ? "" : "s")}?\n\nThe keys are removed from Windows Credential Manager. Vaults and profiles stay on this PC and open again when you sign in with the same key.",
            App.Name, MessageBoxButtons.OKCancel, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2);
        if (answer != DialogResult.OK) return;
        SavedSignIns.DeleteAll();
        currentSavedId = null;
        Notify("saved-changed");
    }
}
