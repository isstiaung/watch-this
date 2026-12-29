// The Windows app: starts the builder, shows it in a window, and stops it on quit. main.swift is the same for a Mac.
// Built by build.ps1 with the compiler that comes with Windows, so it keeps to C# 5.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class Program
{
    [STAThread]
    static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Builder());
    }
}

sealed class Builder : Form
{
    static readonly string Here = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
    static readonly string Named = File.ReadAllText(Path.Combine(Here, @"builder\NAME")).Trim();
    readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill };
    readonly StringBuilder said = new StringBuilder();  // what the server wrote to its error output
    Process server;
    bool leaving;

    public Builder()
    {
        float scale = DeviceDpi / 96f;
        Rectangle screen = Screen.PrimaryScreen.WorkingArea;
        Text = Named;
        Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
        BackColor = Color.FromArgb(213, 218, 221);
        AutoScaleMode = AutoScaleMode.None;
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(Math.Min((int)(1440 * scale), screen.Width), Math.Min((int)(900 * scale), screen.Height));
        MinimumSize = new Size(Math.Min((int)(420 * scale), screen.Width), Math.Min((int)(560 * scale), screen.Height));
        Controls.Add(web);
    }

    protected override async void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        try
        {
            // Private, because the address and key are new each time, so there is nothing to keep.
            string folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Named, "Window");
            CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(null, folder);
            CoreWebView2ControllerOptions options = environment.CreateCoreWebView2ControllerOptions();
            options.IsInPrivateModeEnabled = true;
            await web.EnsureCoreWebView2Async(environment, options);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            if (MessageBox.Show(this, "It needs Microsoft Edge WebView2, which most Windows computers already have.\n\nOpen Microsoft's page to get it?",
                    Named + " can't run", MessageBoxButtons.YesNo) == DialogResult.Yes)
                OpenOutside("https://developer.microsoft.com/microsoft-edge/webview2/");
            Quit();
            return;
        }
        catch (Exception error) { Fail(error.Message); return; }
        web.CoreWebView2.Settings.IsStatusBarEnabled = false;
        web.CoreWebView2.NavigationStarting += (s, a) => { if (!Ours(a.Uri)) { a.Cancel = true; if (a.IsUserInitiated) OpenOutside(a.Uri); } };
        web.CoreWebView2.NewWindowRequested += (s, a) => { a.Handled = true; if (a.IsUserInitiated) OpenOutside(a.Uri); };
        if (Environment.GetEnvironmentVariable("WATCH_THIS_SAY") != null) web.CoreWebView2.NavigationCompleted += Say;
        StartServer();
    }

    void StartServer()
    {
        server = new Process { EnableRaisingEvents = true };
        // Nothing from the person's own Python set-up, and nothing written into the app's folder.
        server.StartInfo = new ProcessStartInfo(Path.Combine(Here, @"python\python.exe"), "-E -s -B \"" + Path.Combine(Here, @"builder\server.py") + "\" --app")
        {
            UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Here,
            RedirectStandardInput = true,  // the server stops when this closes, even if we crash
            RedirectStandardOutput = true, RedirectStandardError = true,
        };
        server.OutputDataReceived += (s, a) =>
        {
            int at = a.Data == null ? -1 : a.Data.IndexOf("http://", StringComparison.Ordinal);
            if (at >= 0) { string address = a.Data.Substring(at).Trim(); Later(() => web.CoreWebView2.Navigate(address)); }
        };
        server.ErrorDataReceived += (s, a) => { if (!string.IsNullOrWhiteSpace(a.Data)) lock (said) said.Clear().Append(a.Data); };
        server.Exited += async (s, a) =>
        {
            await Task.Delay(300);  // a moment for the last of the error to arrive
            string why;
            lock (said) why = said.Length > 0 ? said.ToString() : "The builder stopped.";
            Later(() => Fail(why));
        };
        try { server.Start(); }
        catch (System.ComponentModel.Win32Exception) { server = null; Fail("Part of the app is missing. Install it again."); return; }
        server.BeginOutputReadLine();
        server.BeginErrorReadLine();
    }

    void Later(Action what)
    {
        try { if (!leaving && IsHandleCreated) BeginInvoke(what); }
        catch (InvalidOperationException) { }  // the window has just closed
    }

    static bool Ours(string address)
    {
        Uri uri;
        return Uri.TryCreate(address, UriKind.Absolute, out uri) && (uri.Scheme == "about" || (uri.Scheme == "http" && uri.Host == "localhost"));
    }

    // Links to other sites, like Garmin's download page, belong in the browser.
    static void OpenOutside(string address)
    {
        Uri uri;
        if (Uri.TryCreate(address, UriKind.Absolute, out uri) && (uri.Scheme == "https" || uri.Scheme == "http") && !Ours(address))
            Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
    }

    void Fail(string why)
    {
        if (leaving) return;
        MessageBox.Show(this, why, Named + " can't run");
        Quit();
    }

    void Quit()
    {
        leaving = true;
        Close();
    }

    protected override async void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (leaving || web.CoreWebView2 == null || e.CloseReason == CloseReason.WindowsShutDown) { leaving = true; return; }
        // Give the page a moment to save before the server goes.
        e.Cancel = true;
        leaving = true;
        try { await web.CoreWebView2.ExecuteScriptAsync("dispatchEvent(new Event('pagehide'))"); }
        catch (Exception) { }  // the page has gone already
        await Task.Delay(200);
        Close();
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        base.OnFormClosed(e);
        if (server == null) return;
        try { server.StandardInput.Close(); if (!server.WaitForExit(2000)) server.Kill(); }
        catch (InvalidOperationException) { }  // it has stopped already
    }

    // For opens.py, which checks that a download works: say what the page shows.
    async void Say(object sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        await Task.Delay(4000);
        string text = await web.CoreWebView2.ExecuteScriptAsync("document.body.innerText.replace(/\\s+/g, ' ')");
        byte[] line = new UTF8Encoding(false).GetBytes("The page shows: " + text + "\n");
        using (Stream output = Console.OpenStandardOutput()) output.Write(line, 0, line.Length);
    }
}
