using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Http;
using System.Net.Sockets;
using System.Net;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class Workbench : Form {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern bool SetDllDirectory(string path);
    readonly WebView2 view = new WebView2();
    readonly Label splash = new Label { Text = "AIC    /    正在启动工业调试台…", ForeColor = Color.Gold,
        Font = new Font("Microsoft YaHei UI",22), Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter };
    readonly bool verify;
    readonly string home;
    Process service;
    bool closing,dirty;
    string output = ".local/desktop-check.log";

    [STAThread] static int Main(string[] args) {
        Directory.SetCurrentDirectory(AppDomain.CurrentDomain.BaseDirectory);
        SetDllDirectory(Path.GetFullPath("runtime/desktop"));
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        using (var form = new Workbench(args)) Application.Run(form);
        return Environment.ExitCode;
    }
    Workbench(string[] args) {
        verify = Array.IndexOf(args,"--verify")>=0;
        int port=18790;
        foreach (var arg in args) if(arg.StartsWith("--port=")) port=int.Parse(arg.Substring(7));
        home="http://127.0.0.1:"+port+"/";
        Text="AIC  /  终末地基建调试器";
        BackColor=Color.FromArgb(16,22,29);
        MinimumSize=new Size(960,600);
        Size=new Size(1440,900);
        StartPosition=FormStartPosition.CenterScreen;
        if (!verify) WindowState=FormWindowState.Maximized;
        else { ShowInTaskbar=false; Opacity=0; Directory.CreateDirectory(".local"); File.WriteAllText(output,""); }
        view.Dock=DockStyle.Fill;
        view.DefaultBackgroundColor=BackColor;
        Controls.Add(view);
        Controls.Add(splash);
        splash.BringToFront();
        Shown+=Boot;
    }
    static string Java() {
        var provided=Environment.GetEnvironmentVariable("AIC_JAVA");
        if(!String.IsNullOrEmpty(provided)) return provided;
        var path=Path.Combine(Environment.GetEnvironmentVariable("JAVA_HOME")??"", "bin","java.exe");
        if(File.Exists(path)) return path;
        var jdks=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".jdks");
        if(Directory.Exists(jdks)) foreach(var jdk in Directory.GetDirectories(jdks,"*22*")){
            var exe=Path.Combine(jdk,"bin","java.exe");
            if(File.Exists(exe))return exe;
        }
        return "java.exe";
    }
    async Task LaunchService() {
        var uri=new Uri(home);
        var probe=new TcpListener(IPAddress.Loopback,uri.Port);
        try {probe.Start();} catch(SocketException) {throw new Exception("本机端口 "+uri.Port+" 已占用。请关闭旧实例或使用 run.ps1 -Port 指定其他端口。");}
        finally {probe.Stop();}
        var start=new ProcessStartInfo(Java(), "-Xmx2g -cp runtime/studio.jar;runtime/lib/* services.system.api.Main");
        start.UseShellExecute=false;
        start.CreateNoWindow=true;
        start.WorkingDirectory=Environment.CurrentDirectory;
        start.EnvironmentVariables["AIC_PORT"]=uri.Port.ToString();
        start.EnvironmentVariables["AIC_WEB_ROOT"]=Path.GetFullPath("dist");
        service=Process.Start(start);
        using(var client=new HttpClient(new HttpClientHandler { UseProxy=false })) {
            client.Timeout=TimeSpan.FromSeconds(2);
            for(int i=0; i<100 && !closing; i++) {
                if(service.HasExited) throw new Exception("Scala 服务未启动，请检查 Java 22 与 runtime 目录。");
                try { using(var response=await client.GetAsync(home+"health")) if(response.IsSuccessStatusCode && !service.HasExited) return; }
                catch(HttpRequestException) {} catch(TaskCanceledException) {}
                await Task.Delay(200);
            }
        }
        throw new Exception("启动超时");
    }
    async void Boot(object sender, EventArgs args) {
        try {
            string data=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"AICDebugger",verify?"Check":"Desktop");
            await LaunchService();
            if(closing)return;
            var env=await CoreWebView2Environment.CreateAsync(null,data);
            await view.EnsureCoreWebView2Async(env);
            var core=view.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled=false;
            core.Settings.AreBrowserAcceleratorKeysEnabled=false;
            core.Settings.IsZoomControlEnabled=false;
            core.Settings.IsStatusBarEnabled=false;
            core.NavigationStarting+=(s,e)=>{ if(!e.Uri.StartsWith(home,StringComparison.Ordinal))e.Cancel=true; };
            core.NewWindowRequested+=(s,e)=>e.Handled=true;
            core.WebMessageReceived+=(s,e)=>{
                if(!e.Source.StartsWith(home,StringComparison.Ordinal))return;
                string msg=e.TryGetWebMessageAsString();
                if(msg=="dirty"||msg=="clean")dirty=msg=="dirty";
                if(msg=="fullscreen"){
                    bool full=FormBorderStyle==FormBorderStyle.None;
                    WindowState=FormWindowState.Normal;
                    FormBorderStyle=full?FormBorderStyle.Sizable:FormBorderStyle.None;
                    WindowState=FormWindowState.Maximized;
                }
            };
            core.NavigationCompleted+=(s,e)=>{splash.Hide();view.Focus();};
            core.Navigate(home);
            if(verify)await Check(core);
        } catch(Exception ex) {
            if(closing)return;
            Environment.ExitCode=1;
            if(verify)File.AppendAllText(output,ex.ToString());
            else MessageBox.Show(ex.Message,Text,MessageBoxButtons.OK,MessageBoxIcon.Error);
            Close();
        }
    }
    async Task Check(CoreWebView2 core) {
        for(int i=0;i<250;i++){
            await Task.Delay(120);
            var state=await core.ExecuteScriptAsync(@"(()=>{
              const app=document.querySelector('.app')
              if(!app||!document.querySelector('canvas'))return 'boot'
              if(!window.started){window.started=true; document.querySelector('header .primary').click()}
              return app.dataset.run+' '+app.dataset.frames+' '+app.dataset.tick
            })()");
            File.AppendAllText(output,state+Environment.NewLine);
            if(state.Contains("ready ") && !state.EndsWith(" 0\"")){
                using(var image=File.Create(".local/desktop-check.png"))
                    await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,image);
                Close();
                return;
            }
        }
        throw new Exception("桌面仿真未完成");
    }
    protected override void OnFormClosing(FormClosingEventArgs e) {
        if(!verify && dirty && MessageBox.Show("有未保存的修改，仍然退出？",Text,MessageBoxButtons.YesNo)!=DialogResult.Yes){e.Cancel=true;return;}
        closing=true;
        base.OnFormClosing(e);
    }
    protected override void OnFormClosed(FormClosedEventArgs e) {
        view.Dispose();
        if(service!=null){
            if(!service.HasExited) service.Kill();
            service.Dispose();
        }
        base.OnFormClosed(e);
    }
}
