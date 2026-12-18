using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("Keyword Planner SEO — Trình Quản Lý Máy Chủ")]
[assembly: AssemblyDescription("Mini Launcher & System Tray quản lý máy chủ Keyword Planner SEO")]
[assembly: AssemblyProduct("Keyword Planner SEO")]
[assembly: AssemblyVersion("1.9.0.0")]
[assembly: AssemblyFileVersion("1.9.0.0")]

namespace KeywordPlannerLauncher
{
    internal enum ServerState
    {
        Stopped,
        Starting,
        Running,
        Stopping
    }

    internal enum VectorIconKind
    {
        None,
        Globe,
        Play,
        Refresh,
        Stop,
        Power,
        Panel,
        Lock,
        Eye,
        EyeOff
    }

    internal static class VectorIcons
    {
        public static void Draw(Graphics g, VectorIconKind kind, RectangleF box, Color color, float strokeWidth)
        {
            if (kind == VectorIconKind.None) return;

            SmoothingMode prevSmooth = g.SmoothingMode;
            g.SmoothingMode = SmoothingMode.AntiAlias;

            using (Pen pen = new Pen(color, strokeWidth))
            using (SolidBrush brush = new SolidBrush(color))
            {
                pen.StartCap = LineCap.Round;
                pen.EndCap = LineCap.Round;
                pen.LineJoin = LineJoin.Round;

                switch (kind)
                {
                    case VectorIconKind.Globe:
                    {
                        RectangleF circle = MapRect(box, 2.2f, 2.2f, 19.6f, 19.6f);
                        RectangleF meridian = MapRect(box, 7.6f, 2.2f, 8.8f, 19.6f);
                        g.DrawEllipse(pen, circle);
                        g.DrawEllipse(pen, meridian);
                        g.DrawLine(pen, MapPt(box, 2.6f, 12f), MapPt(box, 21.4f, 12f));
                        break;
                    }
                    case VectorIconKind.Play:
                    {
                        PointF[] tri = new PointF[]
                        {
                            MapPt(box, 6.2f, 4.2f),
                            MapPt(box, 19.8f, 12f),
                            MapPt(box, 6.2f, 19.8f)
                        };
                        g.FillPolygon(brush, tri);
                        break;
                    }
                    case VectorIconKind.Refresh:
                    {
                        RectangleF arcRect = MapRect(box, 3.2f, 3.2f, 17.6f, 17.6f);
                        g.DrawArc(pen, arcRect, 200f, 140f);
                        g.DrawLines(pen, new PointF[]
                        {
                            MapPt(box, 20.4f, 3.6f),
                            MapPt(box, 20.4f, 8.9f),
                            MapPt(box, 15.1f, 8.9f)
                        });

                        g.DrawArc(pen, arcRect, 20f, 140f);
                        g.DrawLines(pen, new PointF[]
                        {
                            MapPt(box, 3.6f, 20.4f),
                            MapPt(box, 3.6f, 15.1f),
                            MapPt(box, 8.9f, 15.1f)
                        });
                        break;
                    }
                    case VectorIconKind.Stop:
                    {
                        RectangleF sq = MapRect(box, 5.2f, 5.2f, 13.6f, 13.6f);
                        float rad = Math.Max(1.5f, box.Width * 0.11f);
                        using (GraphicsPath path = LauncherForm.CreateRoundedPath(sq, rad))
                        {
                            g.FillPath(brush, path);
                        }
                        break;
                    }
                    case VectorIconKind.Power:
                    {
                        RectangleF arcRect = MapRect(box, 3.6f, 4.2f, 16.8f, 16.8f);
                        g.DrawArc(pen, arcRect, -52f, 284f);
                        g.DrawLine(pen, MapPt(box, 12f, 2.2f), MapPt(box, 12f, 11.6f));
                        break;
                    }
                    case VectorIconKind.Panel:
                    {
                        RectangleF win = MapRect(box, 2.5f, 4f, 19f, 16f);
                        float rad = Math.Max(1.5f, box.Width * 0.1f);
                        using (GraphicsPath path = LauncherForm.CreateRoundedPath(win, rad))
                        {
                            g.DrawPath(pen, path);
                        }
                        g.DrawLine(pen, MapPt(box, 2.8f, 9f), MapPt(box, 21.2f, 9f));
                        break;
                    }
                    case VectorIconKind.Lock:
                    {
                        RectangleF body = MapRect(box, 5f, 11f, 14f, 10f);
                        float rad = Math.Max(1.5f, box.Width * 0.1f);
                        using (GraphicsPath path = LauncherForm.CreateRoundedPath(body, rad))
                        {
                            g.DrawPath(pen, path);
                        }
                        RectangleF shackle = MapRect(box, 8f, 3.8f, 8f, 8.5f);
                        g.DrawArc(pen, shackle, 180f, 180f);
                        g.DrawLine(pen, MapPt(box, 8f, 8f), MapPt(box, 8f, 11f));
                        g.DrawLine(pen, MapPt(box, 16f, 8f), MapPt(box, 16f, 11f));
                        break;
                    }
                    case VectorIconKind.Eye:
                    {
                        g.DrawBezier(pen, MapPt(box, 1.8f, 12f), MapPt(box, 6.8f, 4.2f), MapPt(box, 17.2f, 4.2f), MapPt(box, 22.2f, 12f));
                        g.DrawBezier(pen, MapPt(box, 1.8f, 12f), MapPt(box, 6.8f, 19.8f), MapPt(box, 17.2f, 19.8f), MapPt(box, 22.2f, 12f));
                        g.DrawEllipse(pen, MapRect(box, 9.1f, 9.1f, 5.8f, 5.8f));
                        break;
                    }
                    case VectorIconKind.EyeOff:
                    {
                        g.DrawBezier(pen, MapPt(box, 1.8f, 12f), MapPt(box, 6.8f, 4.2f), MapPt(box, 17.2f, 4.2f), MapPt(box, 22.2f, 12f));
                        g.DrawBezier(pen, MapPt(box, 1.8f, 12f), MapPt(box, 6.8f, 19.8f), MapPt(box, 17.2f, 19.8f), MapPt(box, 22.2f, 12f));
                        g.DrawEllipse(pen, MapRect(box, 9.3f, 9.3f, 5.4f, 5.4f));
                        g.DrawLine(pen, MapPt(box, 3.5f, 3.5f), MapPt(box, 20.5f, 20.5f));
                        break;
                    }
                }
            }

            g.SmoothingMode = prevSmooth;
        }

        public static Bitmap RenderMenuBitmap(VectorIconKind kind, Color color, int sizePx)
        {
            Bitmap bmp = new Bitmap(sizePx, sizePx);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.Clear(Color.Transparent);
                float pad = Math.Max(1f, sizePx * 0.06f);
                Draw(g, kind, new RectangleF(pad, pad, sizePx - pad * 2f, sizePx - pad * 2f), color, Math.Max(1.4f, sizePx * 0.105f));
            }
            return bmp;
        }

        private static PointF MapPt(RectangleF b, float x24, float y24)
        {
            return new PointF(b.X + (x24 / 24f) * b.Width, b.Y + (y24 / 24f) * b.Height);
        }

        private static RectangleF MapRect(RectangleF b, float x24, float y24, float w24, float h24)
        {
            return new RectangleF(
                b.X + (x24 / 24f) * b.Width,
                b.Y + (y24 / 24f) * b.Height,
                (w24 / 24f) * b.Width,
                (h24 / 24f) * b.Height);
        }
    }

    internal sealed class HealthSnapshot
    {
        public bool Running;
        public int Port = 3000;
        public string ServerVersion = "";
        public string StorageEngine = "SQLite";
        public bool AdsReady;
        public bool SerpReady;
        public bool GeminiReady;
        public string PublicUrl = "";
        public bool TunnelConfigured;
        public bool TunnelConnected;
    }

    internal sealed class LauncherPrefs
    {
        public bool autoStartAndOpen = true;
        public bool minimizeToTrayOnClose = true;
        public bool trayHintShown = false;
    }

    internal static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        private const string MutexName = @"Local\KeywordPlannerSeoLauncher_Mutex_v1";
        private const string WakeEventName = @"Local\KeywordPlannerSeoLauncher_Wake_v1";

        [STAThread]
        private static void Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool startInTray = false;
            bool suppressAutoOpen = false;
            bool stopOnly = false;

            foreach (string rawArg in args)
            {
                string a = (rawArg ?? "").Trim().ToLowerInvariant();
                if (a == "--tray" || a == "--minimized") startInTray = true;
                else if (a == "--no-open") suppressAutoOpen = true;
                else if (a == "--stop") stopOnly = true;
            }

            string appRoot = ResolveAppRoot();
            int preferredPort = ReadPreferredPort(appRoot);

            if (stopOnly)
            {
                LauncherForm.TrySendShutdownSync(preferredPort);
                return;
            }

            bool createdNew;
            using (Mutex mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    try
                    {
                        using (EventWaitHandle wake = EventWaitHandle.OpenExisting(WakeEventName))
                        {
                            wake.Set();
                        }
                    }
                    catch { }
                    return;
                }

                using (EventWaitHandle wakeEvent = new EventWaitHandle(false, EventResetMode.AutoReset, WakeEventName))
                {
                    LauncherForm form = new LauncherForm(appRoot, preferredPort, startInTray, suppressAutoOpen, wakeEvent);
                    Application.Run(form);
                }
            }
        }

        private static string ResolveAppRoot()
        {
            string dir = AppDomain.CurrentDomain.BaseDirectory;
            for (int i = 0; i < 4 && !string.IsNullOrEmpty(dir); i++)
            {
                if (File.Exists(Path.Combine(dir, "src", "start.mjs")))
                {
                    return dir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                }
                DirectoryInfo parent = Directory.GetParent(dir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
                dir = parent != null ? parent.FullName : null;
            }
            return AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        }

        private static int ReadPreferredPort(string appRoot)
        {
            try
            {
                string envPath = Path.Combine(appRoot, ".env");
                if (File.Exists(envPath))
                {
                    foreach (string line in File.ReadAllLines(envPath, Encoding.UTF8))
                    {
                        string trimmed = line.Trim();
                        if (trimmed.StartsWith("PORT=", StringComparison.OrdinalIgnoreCase))
                        {
                            string val = trimmed.Substring(5).Trim().Trim('"', '\'');
                            int p;
                            if (int.TryParse(val, out p) && p > 0 && p < 65535) return p;
                        }
                    }
                }
            }
            catch { }
            return 3000;
        }
    }

    internal sealed class ModernButton : Control
    {
        public Color BaseColor { get; set; }
        public Color HoverColor { get; set; }
        public Color BorderColor { get; set; }
        public Color ClearBackgroundColor { get; set; }
        public Color DisabledBackColor { get; set; }
        public Color DisabledForeColor { get; set; }
        public int CornerRadius { get; set; }
        public VectorIconKind IconKind { get; set; }
        public int IconSizePx { get; set; }

        private bool _hovered;
        private bool _pressed;

        public ModernButton()
        {
            SetStyle(
                ControlStyles.AllPaintingInWmPaint |
                ControlStyles.UserPaint |
                ControlStyles.OptimizedDoubleBuffer |
                ControlStyles.ResizeRedraw |
                ControlStyles.StandardClick,
                true);
            Cursor = Cursors.Hand;
            BaseColor = Color.FromArgb(37, 99, 235);
            HoverColor = Color.FromArgb(59, 130, 246);
            BorderColor = Color.Transparent;
            ClearBackgroundColor = Color.Empty;
            ForeColor = Color.White;
            DisabledBackColor = Color.FromArgb(20, 30, 52);
            DisabledForeColor = Color.FromArgb(88, 104, 132);
            CornerRadius = 7;
            IconKind = VectorIconKind.None;
            IconSizePx = 15;
        }

        protected override void OnEnabledChanged(EventArgs e)
        {
            base.OnEnabledChanged(e);
            Cursor = Enabled ? Cursors.Hand : Cursors.Default;
            if (!Enabled)
            {
                _hovered = false;
                _pressed = false;
            }
            Invalidate();
        }

        protected override void OnMouseEnter(EventArgs e)
        {
            base.OnMouseEnter(e);
            if (Enabled) { _hovered = true; Invalidate(); }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            _hovered = false;
            _pressed = false;
            Invalidate();
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (Enabled && e.Button == MouseButtons.Left) { _pressed = true; Invalidate(); }
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            _pressed = false;
            Invalidate();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
            Color bgClear = ClearBackgroundColor != Color.Empty
                ? ClearBackgroundColor
                : (Parent != null ? Parent.BackColor : Color.FromArgb(11, 17, 32));
            g.Clear(bgClear);

            RectangleF rect = new RectangleF(0.5f, 0.5f, Width - 2f, Height - 2f);
            Color fill = !Enabled
                ? DisabledBackColor
                : (_pressed ? Darken(HoverColor, 0.88f) : (_hovered ? HoverColor : BaseColor));
            Color border = !Enabled
                ? Color.FromArgb(32, 44, 70)
                : (BorderColor == Color.Transparent ? fill : BorderColor);
            Color textCol = Enabled ? ForeColor : DisabledForeColor;

            using (GraphicsPath path = LauncherForm.CreateRoundedPath(rect, CornerRadius))
            using (SolidBrush brush = new SolidBrush(fill))
            using (Pen pen = new Pen(border, 1f))
            {
                g.FillPath(brush, path);
                g.DrawPath(pen, path);
            }

            using (SolidBrush textBrush = new SolidBrush(textCol))
            using (StringFormat sf = new StringFormat())
            {
                sf.Alignment = StringAlignment.Near;
                sf.LineAlignment = StringAlignment.Center;
                sf.FormatFlags = StringFormatFlags.NoWrap;

                if (IconKind == VectorIconKind.None)
                {
                    sf.Alignment = StringAlignment.Center;
                    g.DrawString(Text, Font, textBrush, new RectangleF(0, 0, Width, Height), sf);
                }
                else if (string.IsNullOrEmpty(Text))
                {
                    float iconX = (Width - IconSizePx) / 2f;
                    float iconY = (Height - IconSizePx) / 2f;
                    VectorIcons.Draw(
                        g,
                        IconKind,
                        new RectangleF(iconX, iconY, IconSizePx, IconSizePx),
                        textCol,
                        Math.Max(1.4f, IconSizePx * 0.11f));
                }
                else
                {
                    SizeF textSz = g.MeasureString(Text, Font);
                    float gap = Math.Max(5f, IconSizePx * 0.42f);
                    float totalW = IconSizePx + gap + textSz.Width;
                    float startX = Math.Max(6f, (Width - totalW) / 2f);
                    float iconY = (Height - IconSizePx) / 2f;

                    VectorIcons.Draw(
                        g,
                        IconKind,
                        new RectangleF(startX, iconY, IconSizePx, IconSizePx),
                        textCol,
                        Math.Max(1.5f, IconSizePx * 0.115f));

                    g.DrawString(
                        Text,
                        Font,
                        textBrush,
                        new RectangleF(startX + IconSizePx + gap, 0.5f, Width - startX - IconSizePx, Height),
                        sf);
                }
            }
        }

        private static Color Darken(Color c, float factor)
        {
            return Color.FromArgb(
                c.A,
                Math.Max(0, Math.Min(255, (int)(c.R * factor))),
                Math.Max(0, Math.Min(255, (int)(c.G * factor))),
                Math.Max(0, Math.Min(255, (int)(c.B * factor))));
        }
    }

    internal sealed class BufferedPanel : Panel
    {
        public BufferedPanel()
        {
            SetStyle(
                ControlStyles.AllPaintingInWmPaint |
                ControlStyles.UserPaint |
                ControlStyles.OptimizedDoubleBuffer |
                ControlStyles.ResizeRedraw,
                true);
        }
    }

    internal sealed class LauncherForm : Form
    {
        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        private static extern bool DestroyIcon(IntPtr handle);

        private readonly string _appRoot;
        private readonly string _prefsPath;
        private readonly int _preferredPort;
        private readonly bool _startInTray;
        private readonly bool _suppressAutoOpen;
        private readonly EventWaitHandle _wakeEvent;
        private readonly float _dpiScale;

        private LauncherPrefs _prefs;
        private ServerState _state = ServerState.Stopped;
        private HealthSnapshot _health = new HealthSnapshot();
        private string _nodePath;
        private Process _nodeProcess;
        private readonly object _procLock = new object();
        private volatile bool _isExiting;
        private volatile bool _pollBusy;
        private bool _logExpanded;
        private bool _urlHovered;
        private RectangleF _urlHitBox;

        // UI Controls
        private BufferedPanel _headerPanel;
        private BufferedPanel _infoCard;
        private BufferedPanel _securityCard;
        private CheckBox _chkRemoteAuth;
        private TextBox _txtRemotePassword;
        private ModernButton _btnTogglePasswordEye;
        private ModernButton _btnSaveSecurity;
        private ToolTip _uiToolTip;
        private string _savedRemotePassword = "";
        private bool _isPasswordVisible;
        private bool _isShowingSaveFlash;
        private bool _suppressSecurityEvents;
        private System.Windows.Forms.Timer _saveFeedbackTimer;
        private ModernButton _btnOpenWeb;
        private ModernButton _btnStart;
        private ModernButton _btnRestart;
        private ModernButton _btnStop;
        private CheckBox _chkAutoStart;
        private CheckBox _chkMinToTray;
        private Label _lblToggleLog;
        private Label _lblClearLog;
        private Label _lblFullExit;
        private TextBox _txtLog;

        // Tray & Timers
        private NotifyIcon _trayIcon;
        private ContextMenuStrip _trayMenu;
        private ToolStripMenuItem _miOpenWeb;
        private ToolStripMenuItem _miOpenDomain;
        private ToolStripMenuItem _miToggleSecurity;
        private ToolStripMenuItem _miStart;
        private ToolStripMenuItem _miRestart;
        private ToolStripMenuItem _miStop;
        private Icon _iconRunning;
        private Icon _iconBusy;
        private Icon _iconStopped;
        private System.Windows.Forms.Timer _healthTimer;
        private Thread _wakeListenerThread;

        // Theme Colors (aligned with public/styles.css)
        private static readonly Color ColBg = Color.FromArgb(11, 17, 32);       // #0b1120
        private static readonly Color ColCard = Color.FromArgb(24, 35, 60);     // #18233c
        private static readonly Color ColBorder = Color.FromArgb(40, 54, 85);   // #283655
        private static readonly Color ColText = Color.FromArgb(241, 245, 249);  // #f1f5f9
        private static readonly Color ColMuted = Color.FromArgb(148, 163, 184); // #94a3b8
        private static readonly Color ColBlue = Color.FromArgb(59, 130, 246);   // #3b82f6
        private static readonly Color ColLink = Color.FromArgb(96, 165, 250);   // #60a5fa
        private static readonly Color ColGreen = Color.FromArgb(16, 185, 129);  // #10b981
        private static readonly Color ColAmber = Color.FromArgb(245, 158, 11);  // #f59e0b
        private static readonly Color ColRed = Color.FromArgb(239, 68, 68);     // #ef4444

        public LauncherForm(string appRoot, int preferredPort, bool startInTray, bool suppressAutoOpen, EventWaitHandle wakeEvent)
        {
            _appRoot = appRoot;
            _preferredPort = preferredPort;
            _health.Port = preferredPort;
            _startInTray = startInTray;
            _suppressAutoOpen = suppressAutoOpen;
            _wakeEvent = wakeEvent;
            _prefsPath = Path.Combine(_appRoot, "data", "launcher-config.json");

            using (Graphics g = Graphics.FromHwnd(IntPtr.Zero))
            {
                _dpiScale = g.DpiX / 96.0f;
            }

            _prefs = LoadPrefs();
            _nodePath = ResolveNodeExecutable();

            BuildIcons();
            InitializeUi();
            InitializeTray();
            StartWakeListener();
        }

        private int S(int px)
        {
            return (int)Math.Round(px * _dpiScale);
        }

        private int CollapsedClientHeight { get { return S(424); } }
        private int ExpandedClientHeight { get { return S(584); } }

        private void BuildIcons()
        {
            _iconRunning = CreateTrayBadgeIcon(ColGreen);
            _iconBusy = CreateTrayBadgeIcon(ColAmber);
            _iconStopped = CreateTrayBadgeIcon(Color.FromArgb(100, 116, 139));
        }

        private Icon CreateTrayBadgeIcon(Color dotColor)
        {
            int sz = 32;
            using (Bitmap bmp = new Bitmap(sz, sz))
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                g.Clear(Color.Transparent);

                RectangleF box = new RectangleF(1f, 1f, 27f, 27f);
                using (GraphicsPath path = CreateRoundedPath(box, 7f))
                using (LinearGradientBrush bg = new LinearGradientBrush(
                    new PointF(1f, 1f),
                    new PointF(28f, 28f),
                    Color.FromArgb(59, 130, 246),
                    Color.FromArgb(6, 182, 212)))
                {
                    g.FillPath(bg, path);
                }

                using (Font f = new Font("Segoe UI", 11.5f, FontStyle.Bold, GraphicsUnit.Pixel))
                using (StringFormat sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                using (SolidBrush white = new SolidBrush(Color.White))
                {
                    g.DrawString("KP", f, white, new RectangleF(1f, 1.5f, 27f, 27f), sf);
                }

                // Status indicator dot at bottom-right
                RectangleF dotOuter = new RectangleF(19.5f, 19.5f, 11.5f, 11.5f);
                RectangleF dotInner = new RectangleF(21.2f, 21.2f, 8.1f, 8.1f);
                using (SolidBrush darkRing = new SolidBrush(ColBg))
                using (SolidBrush statusFill = new SolidBrush(dotColor))
                {
                    g.FillEllipse(darkRing, dotOuter);
                    g.FillEllipse(statusFill, dotInner);
                }

                IntPtr hIcon = bmp.GetHicon();
                try
                {
                    using (Icon temp = Icon.FromHandle(hIcon))
                    {
                        return (Icon)temp.Clone();
                    }
                }
                finally
                {
                    DestroyIcon(hIcon);
                }
            }
        }

        private void InitializeUi()
        {
            AutoScaleMode = AutoScaleMode.None;
            Text = "Keyword Planner SEO — Quản Lý Máy Chủ";
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            MinimizeBox = true;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = ColBg;
            ForeColor = ColText;
            ClientSize = new Size(S(424), CollapsedClientHeight);

            try
            {
                Icon exeIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (exeIcon != null) Icon = exeIcon;
                else Icon = _iconRunning;
            }
            catch
            {
                Icon = _iconRunning;
            }

            // 1. Header Panel
            _headerPanel = new BufferedPanel
            {
                Location = new Point(S(16), S(14)),
                Size = new Size(S(392), S(44)),
                BackColor = ColBg
            };
            _headerPanel.Paint += OnPaintHeader;
            Controls.Add(_headerPanel);

            // 2. Info Card Panel
            _infoCard = new BufferedPanel
            {
                Location = new Point(S(16), S(68)),
                Size = new Size(S(392), S(78)),
                BackColor = ColBg
            };
            _infoCard.Paint += OnPaintInfoCard;
            _infoCard.MouseMove += OnInfoCardMouseMove;
            _infoCard.MouseLeave += (s, e) => { if (_urlHovered) { _urlHovered = false; _infoCard.Cursor = Cursors.Default; _infoCard.Invalidate(); } };
            _infoCard.MouseClick += OnInfoCardMouseClick;
            Controls.Add(_infoCard);

            // 3. 2x2 Action Buttons (36px standard height, crisp vector GDI+ icons)
            Font btnFont = new Font("Segoe UI", 9.5f, FontStyle.Bold, GraphicsUnit.Point);
            int iconPx = S(15);

            _btnOpenWeb = new ModernButton
            {
                Text = "Mở Giao Diện Web",
                IconKind = VectorIconKind.Globe,
                IconSizePx = iconPx,
                Font = btnFont,
                Location = new Point(S(16), S(158)),
                Size = new Size(S(191), S(36)),
                CornerRadius = S(7),
                BaseColor = Color.FromArgb(37, 99, 235),
                HoverColor = Color.FromArgb(59, 130, 246)
            };
            _btnOpenWeb.Click += (s, e) => OpenWebOrStart();
            Controls.Add(_btnOpenWeb);

            _btnStart = new ModernButton
            {
                Text = "Bật Máy Chủ",
                IconKind = VectorIconKind.Play,
                IconSizePx = S(14),
                Font = btnFont,
                Location = new Point(S(217), S(158)),
                Size = new Size(S(191), S(36)),
                CornerRadius = S(7),
                BaseColor = Color.FromArgb(5, 150, 105),
                HoverColor = Color.FromArgb(16, 185, 129)
            };
            _btnStart.Click += (s, e) => StartServerAsync(false);
            Controls.Add(_btnStart);

            _btnRestart = new ModernButton
            {
                Text = "Khởi Động Lại",
                IconKind = VectorIconKind.Refresh,
                IconSizePx = iconPx,
                Font = btnFont,
                Location = new Point(S(16), S(203)),
                Size = new Size(S(191), S(36)),
                CornerRadius = S(7),
                BaseColor = Color.FromArgb(24, 35, 60),
                HoverColor = Color.FromArgb(36, 52, 88),
                BorderColor = Color.FromArgb(56, 78, 122),
                ForeColor = Color.FromArgb(226, 232, 240)
            };
            _btnRestart.Click += (s, e) => RestartServerAsync();
            Controls.Add(_btnRestart);

            _btnStop = new ModernButton
            {
                Text = "Tắt An Toàn",
                IconKind = VectorIconKind.Stop,
                IconSizePx = iconPx,
                Font = btnFont,
                Location = new Point(S(217), S(203)),
                Size = new Size(S(191), S(36)),
                CornerRadius = S(7),
                BaseColor = Color.FromArgb(46, 20, 30),
                HoverColor = Color.FromArgb(185, 28, 28),
                BorderColor = Color.FromArgb(127, 29, 29),
                ForeColor = Color.FromArgb(252, 165, 165)
            };
            _btnStop.Click += (s, e) => StopServerAsync(false);
            Controls.Add(_btnStop);

            // 4. Remote Subdomain Security Card (Toggle On/Off + Masked Password by Default + Eye Button + Dirty-State Save)
            bool initAuthOn;
            string initPassword;
            ReadSecurityFromEnv(out initAuthOn, out initPassword);
            _savedRemotePassword = initPassword ?? "";
            _isPasswordVisible = false;

            _uiToolTip = new ToolTip
            {
                InitialDelay = 250,
                ReshowDelay = 100,
                AutoPopDelay = 5000
            };

            _securityCard = new BufferedPanel
            {
                Location = new Point(S(16), S(248)),
                Size = new Size(S(392), S(82)),
                BackColor = ColBg
            };
            _securityCard.Paint += OnPaintSecurityCard;
            Controls.Add(_securityCard);

            _suppressSecurityEvents = true;
            _chkRemoteAuth = new CheckBox
            {
                Text = "Bật mã bảo mật Subdomain",
                UseMnemonic = false,
                Font = new Font("Segoe UI", 8.75f, FontStyle.Bold, GraphicsUnit.Point),
                ForeColor = ColText,
                BackColor = ColCard,
                AutoSize = true,
                Checked = initAuthOn,
                Location = new Point(S(12), S(10)),
                Cursor = Cursors.Hand
            };
            _chkRemoteAuth.CheckedChanged += OnRemoteAuthCheckedChanged;
            _securityCard.Controls.Add(_chkRemoteAuth);

            _txtRemotePassword = new TextBox
            {
                BorderStyle = BorderStyle.None,
                BackColor = Color.FromArgb(13, 21, 38),
                ForeColor = ColText,
                Font = new Font("Consolas", 9.75f, FontStyle.Bold, GraphicsUnit.Point),
                PasswordChar = '\u2022',
                Text = _savedRemotePassword,
                Location = new Point(S(88), S(51)),
                Size = new Size(S(182), S(18))
            };
            _txtRemotePassword.GotFocus += (s, e) => _securityCard.Invalidate();
            _txtRemotePassword.LostFocus += (s, e) => _securityCard.Invalidate();
            _txtRemotePassword.TextChanged += (s, e) => SyncSavePasswordButtonState();
            _txtRemotePassword.KeyDown += (s, e) =>
            {
                if (e.KeyCode == Keys.Enter)
                {
                    e.SuppressKeyPress = true;
                    e.Handled = true;
                    if (_btnSaveSecurity != null && _btnSaveSecurity.Enabled && !_isShowingSaveFlash)
                    {
                        SaveSecuritySettings(true);
                    }
                }
            };
            _securityCard.Controls.Add(_txtRemotePassword);
            _suppressSecurityEvents = false;

            _btnTogglePasswordEye = new ModernButton
            {
                Text = "",
                IconKind = VectorIconKind.EyeOff,
                IconSizePx = S(15),
                Location = new Point(S(276), S(47)),
                Size = new Size(S(24), S(24)),
                CornerRadius = S(5),
                ClearBackgroundColor = Color.FromArgb(13, 21, 38),
                BaseColor = Color.FromArgb(13, 21, 38),
                HoverColor = Color.FromArgb(28, 42, 72),
                ForeColor = ColMuted
            };
            _uiToolTip.SetToolTip(_btnTogglePasswordEye, "Hiện / Ẩn mật khẩu");
            _btnTogglePasswordEye.Click += (s, e) => TogglePasswordVisibility();
            _securityCard.Controls.Add(_btnTogglePasswordEye);

            _btnSaveSecurity = new ModernButton
            {
                Text = "Lưu",
                Font = new Font("Segoe UI", 8.75f, FontStyle.Bold, GraphicsUnit.Point),
                Location = new Point(S(312), S(45)),
                Size = new Size(S(68), S(28)),
                CornerRadius = S(6),
                ClearBackgroundColor = ColCard,
                BaseColor = Color.FromArgb(37, 99, 235),
                HoverColor = Color.FromArgb(59, 130, 246),
                DisabledBackColor = Color.FromArgb(20, 30, 52),
                DisabledForeColor = Color.FromArgb(88, 104, 132),
                Enabled = false
            };
            _btnSaveSecurity.Click += (s, e) =>
            {
                if (!_isShowingSaveFlash) SaveSecuritySettings(true);
            };
            _securityCard.Controls.Add(_btnSaveSecurity);

            _saveFeedbackTimer = new System.Windows.Forms.Timer { Interval = 1200 };
            _saveFeedbackTimer.Tick += (s, e) =>
            {
                _saveFeedbackTimer.Stop();
                _isShowingSaveFlash = false;
                if (_btnSaveSecurity != null && !_isExiting)
                {
                    _btnSaveSecurity.Text = "Lưu";
                    _btnSaveSecurity.BaseColor = Color.FromArgb(37, 99, 235);
                    _btnSaveSecurity.HoverColor = Color.FromArgb(59, 130, 246);
                    SyncSavePasswordButtonState();
                }
            };

            // 5. Checkboxes (UseMnemonic = false so '&' renders literally)
            Font chkFont = new Font("Segoe UI", 8.75f, FontStyle.Regular, GraphicsUnit.Point);

            _chkAutoStart = new CheckBox
            {
                Text = "Tự bật máy chủ & mở trình duyệt khi khởi động",
                UseMnemonic = false,
                Font = chkFont,
                ForeColor = Color.FromArgb(203, 213, 225),
                BackColor = ColBg,
                AutoSize = true,
                Checked = _prefs.autoStartAndOpen,
                Location = new Point(S(18), S(339)),
                Cursor = Cursors.Hand
            };
            _chkAutoStart.CheckedChanged += (s, e) =>
            {
                _prefs.autoStartAndOpen = _chkAutoStart.Checked;
                SavePrefs();
            };
            Controls.Add(_chkAutoStart);

            _chkMinToTray = new CheckBox
            {
                Text = "Thu gọn xuống khay đồng hồ (System Tray) khi bấm [X]",
                UseMnemonic = false,
                Font = chkFont,
                ForeColor = Color.FromArgb(203, 213, 225),
                BackColor = ColBg,
                AutoSize = true,
                Checked = _prefs.minimizeToTrayOnClose,
                Location = new Point(S(18), S(363)),
                Cursor = Cursors.Hand
            };
            _chkMinToTray.CheckedChanged += (s, e) =>
            {
                _prefs.minimizeToTrayOnClose = _chkMinToTray.Checked;
                SavePrefs();
            };
            Controls.Add(_chkMinToTray);

            // 6. Footer Strip (Log Toggle + Clear Log + Full Exit)
            Font footerFont = new Font("Segoe UI", 8.5f, FontStyle.Regular, GraphicsUnit.Point);

            _lblToggleLog = new Label
            {
                Text = "▼ Xem nhật ký (Log)",
                UseMnemonic = false,
                Font = footerFont,
                ForeColor = ColMuted,
                AutoSize = true,
                Location = new Point(S(16), S(395)),
                Cursor = Cursors.Hand
            };
            _lblToggleLog.MouseEnter += (s, e) => _lblToggleLog.ForeColor = ColLink;
            _lblToggleLog.MouseLeave += (s, e) => _lblToggleLog.ForeColor = ColMuted;
            _lblToggleLog.Click += (s, e) => ToggleLogDrawer();
            Controls.Add(_lblToggleLog);

            _lblClearLog = new Label
            {
                Text = "Xóa log",
                UseMnemonic = false,
                Font = footerFont,
                ForeColor = ColMuted,
                AutoSize = true,
                Location = new Point(S(152), S(395)),
                Cursor = Cursors.Hand,
                Visible = false
            };
            _lblClearLog.MouseEnter += (s, e) => _lblClearLog.ForeColor = ColText;
            _lblClearLog.MouseLeave += (s, e) => _lblClearLog.ForeColor = ColMuted;
            _lblClearLog.Click += (s, e) => _txtLog.Clear();
            Controls.Add(_lblClearLog);

            _lblFullExit = new Label
            {
                Text = "⏻ Tắt Server & Thoát hẳn",
                UseMnemonic = false,
                Font = new Font("Segoe UI", 8.5f, FontStyle.Bold, GraphicsUnit.Point),
                ForeColor = Color.FromArgb(248, 113, 113),
                AutoSize = false,
                TextAlign = ContentAlignment.MiddleRight,
                Location = new Point(S(220), S(393)),
                Size = new Size(S(188), S(20)),
                Cursor = Cursors.Hand
            };
            _lblFullExit.MouseEnter += (s, e) => _lblFullExit.ForeColor = Color.FromArgb(254, 202, 202);
            _lblFullExit.MouseLeave += (s, e) => _lblFullExit.ForeColor = Color.FromArgb(248, 113, 113);
            _lblFullExit.Click += (s, e) => ExitCompletely();
            Controls.Add(_lblFullExit);

            // 7. Collapsible Console Log Box
            _txtLog = new TextBox
            {
                Multiline = true,
                ReadOnly = true,
                ScrollBars = ScrollBars.Vertical,
                WordWrap = true,
                BackColor = Color.FromArgb(8, 13, 24),
                ForeColor = Color.FromArgb(203, 213, 225),
                BorderStyle = BorderStyle.FixedSingle,
                Font = new Font("Consolas", 8.5f, FontStyle.Regular, GraphicsUnit.Point),
                Location = new Point(S(16), S(424)),
                Size = new Size(S(392), S(146)),
                Visible = false
            };
            Controls.Add(_txtLog);

            UpdateUiState();
        }

        private void InitializeTray()
        {
            int menuIconPx = S(16);
            _trayMenu = new ContextMenuStrip();
            _trayMenu.Font = new Font("Segoe UI", 9f, FontStyle.Regular, GraphicsUnit.Point);
            _trayMenu.ImageScalingSize = new Size(menuIconPx, menuIconPx);

            _miOpenWeb = new ToolStripMenuItem(
                "Mở Giao diện Web (localhost:" + _health.Port + ")",
                VectorIcons.RenderMenuBitmap(VectorIconKind.Globe, Color.FromArgb(37, 99, 235), menuIconPx));
            _miOpenWeb.Font = new Font("Segoe UI", 9f, FontStyle.Bold, GraphicsUnit.Point);
            _miOpenWeb.Click += (s, e) => OpenWebOrStart();

            _miOpenDomain = new ToolStripMenuItem(
                "Mở Tên Miền Riêng",
                VectorIcons.RenderMenuBitmap(VectorIconKind.Globe, Color.FromArgb(16, 185, 129), menuIconPx));
            _miOpenDomain.Visible = false;
            _miOpenDomain.Click += (s, e) =>
            {
                if (!string.IsNullOrEmpty(_health.PublicUrl)) OpenBrowserUrl(_health.PublicUrl);
            };

            ToolStripMenuItem miShow = new ToolStripMenuItem(
                "Hiện Bảng Điều Khiển",
                VectorIcons.RenderMenuBitmap(VectorIconKind.Panel, Color.FromArgb(71, 85, 105), menuIconPx));
            miShow.Click += (s, e) => RestoreFromTray();

            _miToggleSecurity = new ToolStripMenuItem(
                "Khóa Mật Khẩu Subdomain: ĐANG BẬT",
                VectorIcons.RenderMenuBitmap(VectorIconKind.Lock, Color.FromArgb(16, 185, 129), menuIconPx));
            _miToggleSecurity.Click += (s, e) =>
            {
                if (_chkRemoteAuth != null)
                {
                    _chkRemoteAuth.Checked = !_chkRemoteAuth.Checked;
                }
            };

            _miStart = new ToolStripMenuItem(
                "Bật Máy Chủ",
                VectorIcons.RenderMenuBitmap(VectorIconKind.Play, Color.FromArgb(5, 150, 105), menuIconPx));
            _miStart.Click += (s, e) => StartServerAsync(false);

            _miRestart = new ToolStripMenuItem(
                "Khởi Động Lại Máy Chủ",
                VectorIcons.RenderMenuBitmap(VectorIconKind.Refresh, Color.FromArgb(37, 99, 235), menuIconPx));
            _miRestart.Click += (s, e) => RestartServerAsync();

            _miStop = new ToolStripMenuItem(
                "Tắt Máy Chủ (Giữ Trình Quản Lý)",
                VectorIcons.RenderMenuBitmap(VectorIconKind.Stop, Color.FromArgb(185, 28, 28), menuIconPx));
            _miStop.Click += (s, e) => StopServerAsync(false);

            ToolStripMenuItem miExit = new ToolStripMenuItem(
                "Tắt Máy Chủ && Thoát Hẳn",
                VectorIcons.RenderMenuBitmap(VectorIconKind.Power, Color.FromArgb(220, 38, 38), menuIconPx));
            miExit.Click += (s, e) => ExitCompletely();

            _trayMenu.Items.Add(_miOpenWeb);
            _trayMenu.Items.Add(_miOpenDomain);
            _trayMenu.Items.Add(miShow);
            _trayMenu.Items.Add(_miToggleSecurity);
            _trayMenu.Items.Add(new ToolStripSeparator());
            _trayMenu.Items.Add(_miStart);
            _trayMenu.Items.Add(_miRestart);
            _trayMenu.Items.Add(_miStop);
            _trayMenu.Items.Add(new ToolStripSeparator());
            _trayMenu.Items.Add(miExit);

            _trayIcon = new NotifyIcon
            {
                Icon = _iconStopped,
                Text = "Keyword Planner SEO — Đã dừng",
                ContextMenuStrip = _trayMenu,
                Visible = true
            };
            _trayIcon.MouseClick += (s, e) =>
            {
                if (e.Button == MouseButtons.Left)
                {
                    RestoreFromTray();
                }
            };
            _trayIcon.DoubleClick += (s, e) => RestoreFromTray();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyDarkTitleBar();
        }

        private void ApplyDarkTitleBar()
        {
            try
            {
                int dark = 1;
                if (DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int)) != 0)
                {
                    DwmSetWindowAttribute(Handle, 19, ref dark, sizeof(int));
                }
            }
            catch { }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);

            if (_startInTray)
            {
                Hide();
            }

            if (string.IsNullOrEmpty(_nodePath))
            {
                AppendLog("[LỖI] Không tìm thấy Node.js trên máy tính. Vui lòng cài đặt Node.js (v22.5+) tại https://nodejs.org");
                UpdateUiState();
            }
            else
            {
                AppendLog("[Hệ thống] Node.js: " + _nodePath);
            }

            // Initial probe + optional auto-start
            ThreadPool.QueueUserWorkItem(_ =>
            {
                HealthSnapshot snap = ProbeServerHealth(_preferredPort, _health.Port);
                BeginInvoke(new Action(() =>
                {
                    ApplyHealthSnapshot(snap);
                    if (snap.Running)
                    {
                        AppendLog("[Hệ thống] Đã kết nối với máy chủ đang chạy sẵn tại cổng " + snap.Port + " (v" + snap.ServerVersion + ").");
                        if (_prefs.autoStartAndOpen && !_suppressAutoOpen && !_startInTray)
                        {
                            OpenBrowserUrl("http://localhost:" + snap.Port);
                        }
                    }
                    else if (_prefs.autoStartAndOpen && !string.IsNullOrEmpty(_nodePath))
                    {
                        StartServerAsync(!_suppressAutoOpen);
                    }
                }));
            });

            _healthTimer = new System.Windows.Forms.Timer { Interval = 2500 };
            _healthTimer.Tick += (s, ev) => PollHealthBackground();
            _healthTimer.Start();
        }

        private void StartWakeListener()
        {
            _wakeListenerThread = new Thread(() =>
            {
                while (!_isExiting)
                {
                    try
                    {
                        if (_wakeEvent.WaitOne(500) && !_isExiting)
                        {
                            if (IsHandleCreated)
                            {
                                BeginInvoke(new Action(RestoreFromTray));
                            }
                        }
                    }
                    catch
                    {
                        break;
                    }
                }
            });
            _wakeListenerThread.IsBackground = true;
            _wakeListenerThread.Start();
        }

        private void RestoreFromTray()
        {
            RefreshSecurityUiFromEnv();
            Show();
            if (WindowState == FormWindowState.Minimized)
            {
                WindowState = FormWindowState.Normal;
            }
            Activate();
            BringToFront();
        }

        private void ToggleLogDrawer()
        {
            _logExpanded = !_logExpanded;
            _txtLog.Visible = _logExpanded;
            _lblClearLog.Visible = _logExpanded;
            _lblToggleLog.Text = _logExpanded ? "▲ Ẩn nhật ký (Log)" : "▼ Xem nhật ký (Log)";
            ClientSize = new Size(S(424), _logExpanded ? ExpandedClientHeight : CollapsedClientHeight);
        }

        private void AppendLog(string line)
        {
            if (string.IsNullOrWhiteSpace(line) || _isExiting) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action<string>(AppendLog), line); } catch { }
                return;
            }

            string ts = DateTime.Now.ToString("HH:mm:ss");
            string msg = "[" + ts + "] " + line.Trim() + Environment.NewLine;
            if (_txtLog.TextLength > 24000)
            {
                _txtLog.Text = _txtLog.Text.Substring(_txtLog.TextLength - 14000);
            }
            _txtLog.AppendText(msg);
        }

        private void PollHealthBackground()
        {
            if (_pollBusy || _isExiting) return;
            if (_state == ServerState.Starting || _state == ServerState.Stopping) return;

            _pollBusy = true;
            int currentPort = _health.Port;
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    HealthSnapshot snap = ProbeServerHealth(_preferredPort, currentPort);
                    if (!_isExiting && IsHandleCreated)
                    {
                        BeginInvoke(new Action(() =>
                        {
                            if (_state == ServerState.Starting || _state == ServerState.Stopping) return;
                            bool wasRunning = (_state == ServerState.Running);
                            ApplyHealthSnapshot(snap);
                            if (wasRunning && !snap.Running)
                            {
                                AppendLog("[Hệ thống] Máy chủ đã dừng (hoặc được tắt từ giao diện Web).");
                            }
                            else if (!wasRunning && snap.Running)
                            {
                                AppendLog("[Hệ thống] Phát hiện máy chủ đang hoạt động tại cổng " + snap.Port + ".");
                            }
                        }));
                    }
                }
                catch { }
                finally
                {
                    _pollBusy = false;
                }
            });
        }

        private void ApplyHealthSnapshot(HealthSnapshot snap)
        {
            _health = snap;
            _state = snap.Running ? ServerState.Running : ServerState.Stopped;
            UpdateUiState();
        }

        private void UpdateUiState()
        {
            bool hasNode = !string.IsNullOrEmpty(_nodePath);
            bool isRunning = (_state == ServerState.Running);
            bool isBusy = (_state == ServerState.Starting || _state == ServerState.Stopping);

            _btnOpenWeb.Enabled = hasNode && !isBusy;
            _btnOpenWeb.Text = isRunning ? "Mở Giao Diện Web" : "Bật & Mở Web";
            _btnStart.Enabled = hasNode && !isRunning && !isBusy;
            _btnRestart.Enabled = hasNode && isRunning && !isBusy;
            _btnStop.Enabled = isRunning && !isBusy;

            if (_trayIcon != null)
            {
                _miOpenWeb.Text = "Mở Giao diện Local (localhost:" + _health.Port + ")";
                _miOpenWeb.Enabled = hasNode && !isBusy;
                if (_miOpenDomain != null)
                {
                    bool hasDom = isRunning && !string.IsNullOrEmpty(_health.PublicUrl);
                    _miOpenDomain.Visible = hasDom;
                    if (hasDom)
                    {
                        _miOpenDomain.Text = "Mở Subdomain (" + _health.PublicUrl.Replace("https://", "").Replace("http://", "") + ")";
                    }
                }
                if (_miToggleSecurity != null && _chkRemoteAuth != null)
                {
                    _miToggleSecurity.Text = _chkRemoteAuth.Checked
                        ? "Khóa Mật Khẩu Subdomain: ĐANG BẬT"
                        : "Khóa Mật Khẩu Subdomain: MỞ TỰ DO";
                }
                _miStart.Enabled = hasNode && !isRunning && !isBusy;
                _miRestart.Enabled = hasNode && isRunning && !isBusy;
                _miStop.Enabled = isRunning && !isBusy;

                if (isBusy)
                {
                    _trayIcon.Icon = _iconBusy;
                    _trayIcon.Text = _state == ServerState.Starting
                        ? "Keyword Planner SEO — Đang khởi động..."
                        : "Keyword Planner SEO — Đang tắt an toàn...";
                }
                else if (isRunning)
                {
                    _trayIcon.Icon = _iconRunning;
                    _trayIcon.Text = "Keyword Planner SEO — Đang chạy (Port " + _health.Port + ")";
                }
                else
                {
                    _trayIcon.Icon = _iconStopped;
                    _trayIcon.Text = "Keyword Planner SEO — Đã dừng";
                }
            }

            _headerPanel.Invalidate();
            _infoCard.Invalidate();
            if (_securityCard != null) _securityCard.Invalidate();
        }

        private void OpenWebOrStart()
        {
            if (_state == ServerState.Running)
            {
                OpenBrowserUrl("http://localhost:" + _health.Port);
            }
            else if (_state == ServerState.Stopped)
            {
                StartServerAsync(true);
            }
        }

        private void StartServerAsync(bool openBrowserWhenReady)
        {
            if (string.IsNullOrEmpty(_nodePath))
            {
                MessageBox.Show(
                    "Không tìm thấy Node.js trên máy tính này.\nVui lòng cài đặt Node.js (bản v22.5 trở lên) tại https://nodejs.org rồi thử lại.",
                    "Thiếu Node.js",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning);
                return;
            }

            if (_state == ServerState.Starting || _state == ServerState.Stopping) return;

            string startScript = Path.Combine(_appRoot, "src", "start.mjs");
            if (!File.Exists(startScript))
            {
                AppendLog("[LỖI] Không tìm thấy file src/start.mjs tại: " + startScript);
                return;
            }

            _state = ServerState.Starting;
            UpdateUiState();
            AppendLog("Đang khởi động máy chủ Keyword Planner SEO...");

            ThreadPool.QueueUserWorkItem(_ =>
            {
                // Quick check in case already running externally
                HealthSnapshot preCheck = ProbeServerHealth(_preferredPort, _health.Port);
                if (preCheck.Running)
                {
                    BeginInvoke(new Action(() =>
                    {
                        ApplyHealthSnapshot(preCheck);
                        AppendLog("Máy chủ đã sẵn sàng tại http://localhost:" + preCheck.Port);
                        if (openBrowserWhenReady) OpenBrowserUrl("http://localhost:" + preCheck.Port);
                    }));
                    return;
                }

                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = _nodePath,
                        Arguments = "\"src/start.mjs\"",
                        WorkingDirectory = _appRoot,
                        CreateNoWindow = true,
                        UseShellExecute = false,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true,
                        StandardOutputEncoding = Encoding.UTF8,
                        StandardErrorEncoding = Encoding.UTF8
                    };
                    psi.EnvironmentVariables["FORCE_COLOR"] = "0";

                    Process proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
                    proc.OutputDataReceived += (s, ev) =>
                    {
                        if (!string.IsNullOrWhiteSpace(ev.Data)) AppendLog(ev.Data);
                    };
                    proc.ErrorDataReceived += (s, ev) =>
                    {
                        if (!string.IsNullOrWhiteSpace(ev.Data)) AppendLog("[STDERR] " + ev.Data);
                    };
                    proc.Exited += (s, ev) =>
                    {
                        lock (_procLock)
                        {
                            if (_nodeProcess == proc) _nodeProcess = null;
                        }
                    };

                    proc.Start();
                    proc.BeginOutputReadLine();
                    proc.BeginErrorReadLine();

                    lock (_procLock)
                    {
                        _nodeProcess = proc;
                    }

                    // Wait up to 8s for /api/health to respond
                    HealthSnapshot readySnap = new HealthSnapshot();
                    for (int attempt = 0; attempt < 32; attempt++)
                    {
                        Thread.Sleep(250);
                        readySnap = ProbeServerHealth(_preferredPort, _preferredPort);
                        if (readySnap.Running) break;
                        if (proc.HasExited) break;
                    }

                    if (IsHandleCreated && !_isExiting)
                    {
                        BeginInvoke(new Action(() =>
                        {
                            ApplyHealthSnapshot(readySnap);
                            if (readySnap.Running)
                            {
                                AppendLog("Máy chủ đã lên sóng tại http://localhost:" + readySnap.Port + " (" + readySnap.StorageEngine + ")");
                                if (openBrowserWhenReady)
                                {
                                    OpenBrowserUrl("http://localhost:" + readySnap.Port);
                                }
                            }
                            else
                            {
                                AppendLog("[Cảnh báo] Máy chủ chưa phản hồi /api/health. Hãy mở mục Xem nhật ký (Log) để kiểm tra.");
                            }
                        }));
                    }
                }
                catch (Exception ex)
                {
                    if (IsHandleCreated && !_isExiting)
                    {
                        BeginInvoke(new Action(() =>
                        {
                            _state = ServerState.Stopped;
                            UpdateUiState();
                            AppendLog("[LỖI KHỞI ĐỘNG] " + ex.Message);
                        }));
                    }
                }
            });
        }

        private void StopServerAsync(bool silent, Action onStoppedCallback = null)
        {
            if (_state == ServerState.Stopping) return;
            _state = ServerState.Stopping;
            UpdateUiState();
            if (!silent) AppendLog("Đang gửi lệnh tắt an toàn & gộp dữ liệu SQLite WAL...");

            int targetPort = _health.Port;
            ThreadPool.QueueUserWorkItem(_ =>
            {
                PerformGracefulStop(targetPort);
                HealthSnapshot afterSnap = ProbeServerHealth(_preferredPort, targetPort);

                if (IsHandleCreated && !_isExiting)
                {
                    BeginInvoke(new Action(() =>
                    {
                        ApplyHealthSnapshot(afterSnap);
                        if (!afterSnap.Running && !silent)
                        {
                            AppendLog("Đã tắt máy chủ an toàn (SQLite WAL đã gộp sạch).");
                        }
                        if (onStoppedCallback != null) onStoppedCallback();
                    }));
                }
                else if (onStoppedCallback != null)
                {
                    onStoppedCallback();
                }
            });
        }

        private void RestartServerAsync()
        {
            if (_state == ServerState.Starting || _state == ServerState.Stopping) return;
            AppendLog("Đang khởi động lại máy chủ để nạp mã nguồn mới...");
            StopServerAsync(true, () => StartServerAsync(false));
        }

        private void PerformGracefulStop(int port)
        {
            TrySendShutdownSync(port);

            Process managedProc;
            lock (_procLock)
            {
                managedProc = _nodeProcess;
            }

            // Wait up to 3.2 seconds for clean exit
            for (int i = 0; i < 16; i++)
            {
                Thread.Sleep(200);
                HealthSnapshot check = ProbeSinglePort(port);
                if (!check.Running)
                {
                    if (managedProc != null)
                    {
                        try { if (!managedProc.HasExited) managedProc.WaitForExit(500); } catch { }
                    }
                    break;
                }
            }

            // Fallback kill ONLY if our own spawned process hung
            if (managedProc != null)
            {
                try
                {
                    if (!managedProc.HasExited)
                    {
                        managedProc.Kill();
                        managedProc.WaitForExit(800);
                    }
                }
                catch { }
                lock (_procLock)
                {
                    if (_nodeProcess == managedProc) _nodeProcess = null;
                }
            }
        }

        internal static bool TrySendShutdownSync(int port)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://localhost:" + port + "/api/shutdown");
                req.Method = "POST";
                req.Proxy = null;
                req.Timeout = 1200;
                req.ReadWriteTimeout = 1200;
                req.ContentLength = 0;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    return resp.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

        private static HealthSnapshot ProbeServerHealth(int preferredPort, int currentKnownPort)
        {
            List<int> candidates = new List<int>();
            if (currentKnownPort > 0) candidates.Add(currentKnownPort);
            for (int p = preferredPort; p <= preferredPort + 5; p++)
            {
                if (!candidates.Contains(p)) candidates.Add(p);
            }

            foreach (int port in candidates)
            {
                HealthSnapshot snap = ProbeSinglePort(port);
                if (snap.Running) return snap;
            }

            return new HealthSnapshot { Running = false, Port = preferredPort };
        }

        private static HealthSnapshot ProbeSinglePort(int port)
        {
            HealthSnapshot result = new HealthSnapshot { Running = false, Port = port };
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://localhost:" + port + "/api/health");
                req.Method = "GET";
                req.Proxy = null;
                req.Timeout = 650;
                req.ReadWriteTimeout = 650;
                req.KeepAlive = false;

                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    if (resp.StatusCode != HttpStatusCode.OK) return result;
                    using (Stream stream = resp.GetResponseStream())
                    using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
                    {
                        string json = reader.ReadToEnd();
                        JavaScriptSerializer ser = new JavaScriptSerializer();
                        Dictionary<string, object> root = ser.Deserialize<Dictionary<string, object>>(json);
                        if (root == null) return result;

                        string appName = GetStr(root, "app");
                        if (appName != "keyword-planner-seo") return result;

                        result.Running = true;
                        result.Port = port;
                        result.ServerVersion = GetStr(root, "serverVersion");

                        Dictionary<string, object> storage = GetDict(root, "storage");
                        if (storage != null)
                        {
                            string eng = GetStr(storage, "engine");
                            if (!string.IsNullOrEmpty(eng)) result.StorageEngine = eng.ToUpperInvariant();
                        }

                        Dictionary<string, object> tunnel = GetDict(root, "tunnel");
                        if (tunnel != null)
                        {
                            result.PublicUrl = GetStr(tunnel, "publicUrl");
                            result.TunnelConfigured = GetBool(tunnel, "configured");
                            result.TunnelConnected = GetBool(tunnel, "connected");
                        }

                        Dictionary<string, object> providers = GetDict(root, "providers");
                        if (providers != null)
                        {
                            Dictionary<string, object> ads = GetDict(providers, "googleAds");
                            if (ads != null) result.AdsReady = GetBool(ads, "ready");

                            Dictionary<string, object> serp = GetDict(providers, "serpHub");
                            if (serp != null) result.SerpReady = GetBool(serp, "configured");

                            Dictionary<string, object> gem = GetDict(providers, "gemini");
                            if (gem != null) result.GeminiReady = GetBool(gem, "configured");
                        }
                    }
                }
            }
            catch { }
            return result;
        }

        private static string GetStr(Dictionary<string, object> d, string key)
        {
            object v;
            return (d != null && d.TryGetValue(key, out v) && v != null) ? Convert.ToString(v) : "";
        }

        private static bool GetBool(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                if (v is bool) return (bool)v;
                bool b;
                if (bool.TryParse(Convert.ToString(v), out b)) return b;
            }
            return false;
        }

        private static Dictionary<string, object> GetDict(Dictionary<string, object> d, string key)
        {
            object v;
            return (d != null && d.TryGetValue(key, out v)) ? (v as Dictionary<string, object>) : null;
        }

        private static void OpenBrowserUrl(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo
                {
                    FileName = url,
                    UseShellExecute = true
                });
            }
            catch { }
        }

        // Custom Painting: Header & Info Card
        private void OnPaintHeader(object sender, PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            // Brand Icon (KP rounded gradient)
            RectangleF iconBox = new RectangleF(0.5f, S(3), S(38), S(38));
            using (GraphicsPath path = CreateRoundedPath(iconBox, S(9)))
            using (LinearGradientBrush grad = new LinearGradientBrush(
                new PointF(0, S(3)),
                new PointF(S(38), S(41)),
                Color.FromArgb(59, 130, 246),
                Color.FromArgb(6, 182, 212)))
            {
                g.FillPath(grad, path);
            }

            using (Font kpFont = new Font("Segoe UI", 11.5f, FontStyle.Bold, GraphicsUnit.Point))
            using (StringFormat sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            using (SolidBrush white = new SolidBrush(Color.White))
            {
                g.DrawString("KP", kpFont, white, iconBox, sf);
            }

            // Title & Subtitle
            using (Font titleFont = new Font("Segoe UI", 11.25f, FontStyle.Bold, GraphicsUnit.Point))
            using (Font subFont = new Font("Segoe UI", 8.25f, FontStyle.Regular, GraphicsUnit.Point))
            using (SolidBrush titleBrush = new SolidBrush(ColText))
            using (SolidBrush subBrush = new SolidBrush(ColMuted))
            {
                g.DrawString("Keyword Planner SEO", titleFont, titleBrush, new PointF(S(48), S(2)));
                g.DrawString("Trình Quản Lý Máy Chủ Local", subFont, subBrush, new PointF(S(49), S(23)));
            }

            // Status Pill on Right
            string badgeText;
            Color pillBg;
            Color pillBorder;
            Color pillDot;
            Color pillTextCol;

            if (_state == ServerState.Running)
            {
                badgeText = "ĐANG CHẠY • :" + _health.Port;
                pillBg = Color.FromArgb(14, 43, 42);
                pillBorder = Color.FromArgb(20, 95, 78);
                pillDot = ColGreen;
                pillTextCol = Color.FromArgb(110, 231, 183);
            }
            else if (_state == ServerState.Starting)
            {
                badgeText = "ĐANG BẬT...";
                pillBg = Color.FromArgb(48, 34, 15);
                pillBorder = Color.FromArgb(120, 75, 18);
                pillDot = ColAmber;
                pillTextCol = Color.FromArgb(252, 211, 77);
            }
            else if (_state == ServerState.Stopping)
            {
                badgeText = "ĐANG TẮT...";
                pillBg = Color.FromArgb(48, 34, 15);
                pillBorder = Color.FromArgb(120, 75, 18);
                pillDot = ColAmber;
                pillTextCol = Color.FromArgb(252, 211, 77);
            }
            else
            {
                badgeText = "ĐÃ DỪNG";
                pillBg = Color.FromArgb(24, 35, 60);
                pillBorder = Color.FromArgb(48, 65, 100);
                pillDot = Color.FromArgb(100, 116, 139);
                pillTextCol = Color.FromArgb(148, 163, 184);
            }

            using (Font badgeFont = new Font("Segoe UI", 8f, FontStyle.Bold, GraphicsUnit.Point))
            {
                SizeF textSz = g.MeasureString(badgeText, badgeFont);
                float pillW = textSz.Width + S(26);
                float pillH = S(25);
                float pillX = _headerPanel.Width - pillW - 1f;
                float pillY = S(9);

                RectangleF pillRect = new RectangleF(pillX, pillY, pillW, pillH);
                using (GraphicsPath pillPath = CreateRoundedPath(pillRect, pillH / 2f))
                using (SolidBrush bgB = new SolidBrush(pillBg))
                using (Pen borderP = new Pen(pillBorder, 1f))
                using (SolidBrush dotB = new SolidBrush(pillDot))
                using (SolidBrush txtB = new SolidBrush(pillTextCol))
                {
                    g.FillPath(bgB, pillPath);
                    g.DrawPath(borderP, pillPath);

                    float dotSz = S(7);
                    g.FillEllipse(dotB, pillX + S(10), pillY + (pillH - dotSz) / 2f, dotSz, dotSz);

                    using (StringFormat sf = new StringFormat { LineAlignment = StringAlignment.Center })
                    {
                        g.DrawString(badgeText, badgeFont, txtB, new RectangleF(pillX + S(21), pillY + 0.5f, pillW - S(22), pillH), sf);
                    }
                }
            }
        }

        private void OnPaintInfoCard(object sender, PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            RectangleF cardRect = new RectangleF(0.5f, 0.5f, _infoCard.Width - 2f, _infoCard.Height - 2f);
            using (GraphicsPath path = CreateRoundedPath(cardRect, S(8)))
            using (SolidBrush bg = new SolidBrush(ColCard))
            using (Pen border = new Pen(ColBorder, 1f))
            {
                g.FillPath(bg, path);
                g.DrawPath(border, path);
            }

            using (Pen divider = new Pen(Color.FromArgb(34, 48, 79), 1f))
            {
                g.DrawLine(divider, S(12), S(39), _infoCard.Width - S(12), S(39));
            }

            using (Font lblFont = new Font("Segoe UI", 8.75f, FontStyle.Regular, GraphicsUnit.Point))
            using (Font boldFont = new Font("Segoe UI", 8.75f, FontStyle.Bold, GraphicsUnit.Point))
            using (Font linkFont = new Font("Segoe UI", 8.75f, _urlHovered ? (FontStyle.Bold | FontStyle.Underline) : FontStyle.Bold, GraphicsUnit.Point))
            using (SolidBrush mutedB = new SolidBrush(ColMuted))
            using (SolidBrush textB = new SolidBrush(ColText))
            using (SolidBrush linkB = new SolidBrush(_state == ServerState.Running ? ColLink : ColMuted))
            {
                // Row 1: Web URL (shows Custom Domain if connected, else localhost) + Storage/Version
                bool showDomainUrl = (_state == ServerState.Running) && !string.IsNullOrEmpty(_health.PublicUrl) && _health.TunnelConnected;
                string row1Label = showDomainUrl ? "Tên miền:" : "Địa chỉ Web:";
                string urlText = showDomainUrl ? _health.PublicUrl : ("http://localhost:" + _health.Port);
                float urlX = showDomainUrl ? S(74) : S(88);

                g.DrawString(row1Label, lblFont, mutedB, new PointF(S(12), S(11)));
                SizeF urlSz = g.MeasureString(urlText, boldFont);
                _urlHitBox = new RectangleF(urlX, S(10), Math.Min(urlSz.Width + S(4), S(205)), S(20));
                g.DrawString(urlText, _state == ServerState.Running ? linkFont : boldFont, linkB, new PointF(urlX, S(11)));

                string metaRight = _state == ServerState.Running
                    ? (_health.StorageEngine + (string.IsNullOrEmpty(_health.ServerVersion) ? "" : " • v" + _health.ServerVersion))
                    : (string.IsNullOrEmpty(_nodePath) ? "Chưa cài Node.js" : "Sẵn sàng bật");
                using (StringFormat rightSf = new StringFormat { Alignment = StringAlignment.Far })
                {
                    g.DrawString(metaRight, lblFont, mutedB, new RectangleF(S(245), S(11), _infoCard.Width - S(257), S(20)), rightSf);
                }

                // Row 2: Live API Providers Status
                if (string.IsNullOrEmpty(_nodePath))
                {
                    using (SolidBrush errB = new SolidBrush(ColRed))
                    {
                        g.DrawString("[!] Chưa tìm thấy Node.js — Hãy cài bản LTS/v22.5+ tại nodejs.org", lblFont, errB, new PointF(S(12), S(48)));
                    }
                }
                else if (_state != ServerState.Running)
                {
                    string hint = _state == ServerState.Starting
                        ? "Đang nạp cơ sở dữ liệu SQLite & kiểm tra cổng kết nối..."
                        : (_state == ServerState.Stopping
                            ? "Đang chốt sổ SQLite WAL an toàn trước khi đóng..."
                            : "Máy chủ đang nghỉ — Bấm [Bật Máy Chủ] hoặc [Bật & Mở Web]");
                    g.DrawString(hint, lblFont, mutedB, new PointF(S(12), S(48)));
                }
                else if (_health.TunnelConfigured || !string.IsNullOrEmpty(_health.PublicUrl))
                {
                    g.DrawString("Kết nối:", lblFont, mutedB, new PointF(S(12), S(48)));
                    float curX = S(68);
                    curX = DrawProviderDot(g, lblFont, "Ads", _health.AdsReady, curX, S(48));
                    curX = DrawProviderDot(g, lblFont, "SERP", _health.SerpReady, curX + S(11), S(48));
                    curX = DrawProviderDot(g, lblFont, "Gemini", _health.GeminiReady, curX + S(11), S(48));
                    DrawProviderDot(g, lblFont, "Domain", _health.TunnelConnected, curX + S(11), S(48));
                }
                else
                {
                    g.DrawString("Trạng thái API:", lblFont, mutedB, new PointF(S(12), S(48)));
                    float curX = S(104);
                    curX = DrawProviderDot(g, lblFont, "Google Ads", _health.AdsReady, curX, S(48));
                    curX = DrawProviderDot(g, lblFont, "SERP", _health.SerpReady, curX + S(12), S(48));
                    DrawProviderDot(g, lblFont, "Gemini AI", _health.GeminiReady, curX + S(12), S(48));
                }
            }
        }

        private float DrawProviderDot(Graphics g, Font font, string label, bool ready, float x, float y)
        {
            float dotSz = S(7);
            Color dotCol = ready ? ColGreen : Color.FromArgb(100, 116, 139);
            Color txtCol = ready ? Color.FromArgb(226, 232, 240) : ColMuted;
            using (SolidBrush db = new SolidBrush(dotCol))
            using (SolidBrush tb = new SolidBrush(txtCol))
            {
                g.FillEllipse(db, x, y + S(5), dotSz, dotSz);
                g.DrawString(label, font, tb, new PointF(x + dotSz + S(4), y));
                SizeF sz = g.MeasureString(label, font);
                return x + dotSz + S(4) + sz.Width;
            }
        }

        private void OnInfoCardMouseMove(object sender, MouseEventArgs e)
        {
            bool over = (_state == ServerState.Running) && _urlHitBox.Contains(e.Location);
            if (over != _urlHovered)
            {
                _urlHovered = over;
                _infoCard.Cursor = over ? Cursors.Hand : Cursors.Default;
                _infoCard.Invalidate();
            }
        }

        private void OnInfoCardMouseClick(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left && _state == ServerState.Running && _urlHitBox.Contains(e.Location))
            {
                bool showDomainUrl = !string.IsNullOrEmpty(_health.PublicUrl) && _health.TunnelConnected;
                OpenBrowserUrl(showDomainUrl ? _health.PublicUrl : ("http://localhost:" + _health.Port));
            }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!_isExiting && e.CloseReason == CloseReason.UserClosing)
            {
                if (_prefs.minimizeToTrayOnClose)
                {
                    e.Cancel = true;
                    Hide();
                    if (!_prefs.trayHintShown && _trayIcon != null)
                    {
                        _prefs.trayHintShown = true;
                        SavePrefs();
                        _trayIcon.ShowBalloonTip(
                            2200,
                            "Keyword Planner SEO vẫn chạy dưới khay hệ thống",
                            "Nhấp vào biểu tượng KP cạnh đồng hồ để mở lại hoặc tắt hẳn máy chủ.",
                            ToolTipIcon.Info);
                    }
                    return;
                }

                // User unchecked minimize-to-tray: shut down server cleanly before closing
                if (_state == ServerState.Running || _state == ServerState.Starting)
                {
                    e.Cancel = true;
                    ExitCompletely();
                    return;
                }
            }

            if (e.CloseReason == CloseReason.WindowsShutDown && (_state == ServerState.Running || _state == ServerState.Starting))
            {
                TrySendShutdownSync(_health.Port);
            }

            CleanupResources();
            base.OnFormClosing(e);
        }

        private void ExitCompletely()
        {
            if (_isExiting) return;
            _isExiting = true;

            if (_healthTimer != null) _healthTimer.Stop();
            try { _wakeEvent.Set(); } catch { }

            bool needStop = (_state == ServerState.Running || _state == ServerState.Starting || _nodeProcess != null);
            if (!needStop)
            {
                CleanupResources();
                Application.Exit();
                return;
            }

            _state = ServerState.Stopping;
            UpdateUiState();
            int port = _health.Port;

            ThreadPool.QueueUserWorkItem(_ =>
            {
                PerformGracefulStop(port);
                if (IsHandleCreated)
                {
                    try
                    {
                        BeginInvoke(new Action(() =>
                        {
                            CleanupResources();
                            Application.Exit();
                        }));
                        return;
                    }
                    catch { }
                }
                Application.Exit();
            });
        }

        private void OnPaintSecurityCard(object sender, PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            RectangleF cardRect = new RectangleF(0.5f, 0.5f, _securityCard.Width - 2f, _securityCard.Height - 2f);
            using (GraphicsPath path = CreateRoundedPath(cardRect, S(8)))
            using (SolidBrush bg = new SolidBrush(ColCard))
            using (Pen border = new Pen(ColBorder, 1f))
            {
                g.FillPath(bg, path);
                g.DrawPath(border, path);
            }

            using (Pen divider = new Pen(Color.FromArgb(34, 48, 79), 1f))
            {
                g.DrawLine(divider, S(12), S(38), _securityCard.Width - S(12), S(38));
            }

            // Status pill on top-right
            bool authOn = _chkRemoteAuth != null && _chkRemoteAuth.Checked;
            string pillText = authOn ? "ĐANG KHÓA" : "MỞ TỰ DO";
            Color pBg = authOn ? Color.FromArgb(14, 43, 42) : Color.FromArgb(48, 34, 15);
            Color pBorder = authOn ? Color.FromArgb(20, 95, 78) : Color.FromArgb(120, 75, 18);
            Color pDot = authOn ? ColGreen : ColAmber;
            Color pTxt = authOn ? Color.FromArgb(110, 231, 183) : Color.FromArgb(252, 211, 77);

            using (Font pFont = new Font("Segoe UI", 7.75f, FontStyle.Bold, GraphicsUnit.Point))
            {
                SizeF sz = g.MeasureString(pillText, pFont);
                float pW = sz.Width + S(22);
                float pH = S(22);
                float pX = _securityCard.Width - pW - S(11);
                float pY = S(8);

                RectangleF pRect = new RectangleF(pX, pY, pW, pH);
                using (GraphicsPath pPath = CreateRoundedPath(pRect, pH / 2f))
                using (SolidBrush bgB = new SolidBrush(pBg))
                using (Pen bPen = new Pen(pBorder, 1f))
                using (SolidBrush dotB = new SolidBrush(pDot))
                using (SolidBrush txtB = new SolidBrush(pTxt))
                {
                    g.FillPath(bgB, pPath);
                    g.DrawPath(bPen, pPath);
                    float dSz = S(6);
                    g.FillEllipse(dotB, pX + S(8), pY + (pH - dSz) / 2f, dSz, dSz);
                    using (StringFormat sf = new StringFormat { LineAlignment = StringAlignment.Center })
                    {
                        g.DrawString(pillText, pFont, txtB, new RectangleF(pX + S(17), pY + 0.5f, pW - S(18), pH), sf);
                    }
                }
            }

            // Bottom row: "Mật khẩu:" label + rounded dark input box wrapper
            using (Font lblFont = new Font("Segoe UI", 8.75f, FontStyle.Regular, GraphicsUnit.Point))
            using (SolidBrush mutedB = new SolidBrush(ColMuted))
            {
                g.DrawString("Mật khẩu:", lblFont, mutedB, new PointF(S(12), S(50)));
            }

            RectangleF inputRect = new RectangleF(S(80), S(45), S(224), S(28));
            bool focused = _txtRemotePassword != null && _txtRemotePassword.Focused;
            Color inpBorderCol = focused ? ColBlue : Color.FromArgb(45, 62, 98);
            using (GraphicsPath inpPath = CreateRoundedPath(inputRect, S(6)))
            using (SolidBrush inpBg = new SolidBrush(Color.FromArgb(13, 21, 38)))
            using (Pen inpPen = new Pen(inpBorderCol, 1f))
            {
                g.FillPath(inpBg, inpPath);
                g.DrawPath(inpPen, inpPath);
            }
        }

        private void OnRemoteAuthCheckedChanged(object sender, EventArgs e)
        {
            if (_suppressSecurityEvents) return;

            if (_chkRemoteAuth.Checked && string.IsNullOrWhiteSpace(_txtRemotePassword.Text))
            {
                MessageBox.Show(
                    "Vui lòng nhập mật khẩu vào ô Mật khẩu trước khi bật khóa bảo mật Subdomain.",
                    "Chưa nhập mật khẩu",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information);
                _suppressSecurityEvents = true;
                _chkRemoteAuth.Checked = false;
                _suppressSecurityEvents = false;
                _txtRemotePassword.Focus();
                return;
            }

            SaveSecuritySettings(false);
        }

        private void TogglePasswordVisibility()
        {
            if (_txtRemotePassword == null || _btnTogglePasswordEye == null) return;
            _isPasswordVisible = !_isPasswordVisible;
            _txtRemotePassword.PasswordChar = _isPasswordVisible ? '\0' : '\u2022';
            _btnTogglePasswordEye.IconKind = _isPasswordVisible ? VectorIconKind.Eye : VectorIconKind.EyeOff;
            _btnTogglePasswordEye.ForeColor = _isPasswordVisible ? ColLink : ColMuted;
            _btnTogglePasswordEye.Invalidate();
            _txtRemotePassword.Invalidate();
        }

        private void SyncSavePasswordButtonState()
        {
            if (_btnSaveSecurity == null || _txtRemotePassword == null) return;
            if (_isShowingSaveFlash) return;

            string current = (_txtRemotePassword.Text ?? "").Trim();
            bool isDirty = !string.Equals(current, _savedRemotePassword ?? "", StringComparison.Ordinal);
            _btnSaveSecurity.Enabled = isDirty;
            _btnSaveSecurity.Invalidate();
        }

        private void SaveSecuritySettings(bool fromSaveButton)
        {
            string pw = (_txtRemotePassword.Text ?? "").Trim();
            bool authOn = _chkRemoteAuth.Checked;

            if (authOn && string.IsNullOrEmpty(pw))
            {
                MessageBox.Show(
                    "Mật khẩu đang để trống. Hãy nhập mật khẩu mới hoặc bỏ tích 'Bật mã bảo mật Subdomain' nếu muốn mở truy cập tự do.",
                    "Thiếu mật khẩu",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning);
                _txtRemotePassword.Focus();
                return;
            }

            _suppressSecurityEvents = true;
            _txtRemotePassword.Text = pw;
            _suppressSecurityEvents = false;

            _savedRemotePassword = pw;
            WriteSecurityToEnv(authOn, pw);
            UpdateUiState();

            if (fromSaveButton && _btnSaveSecurity != null)
            {
                _isShowingSaveFlash = true;
                _btnSaveSecurity.Enabled = true;
                _btnSaveSecurity.Text = "Đã lưu!";
                _btnSaveSecurity.BaseColor = Color.FromArgb(5, 150, 105);
                _btnSaveSecurity.HoverColor = Color.FromArgb(16, 185, 129);
                _btnSaveSecurity.Invalidate();
                _saveFeedbackTimer.Stop();
                _saveFeedbackTimer.Start();
            }
            else
            {
                SyncSavePasswordButtonState();
            }

            if (fromSaveButton)
            {
                AppendLog("[Bảo mật] Đã lưu mật khẩu Subdomain mới (" + (authOn ? "ĐANG KHÓA" : "MỞ TỰ DO") + ").");
            }
            else
            {
                AppendLog(authOn
                    ? "[Bảo mật] Đã BẬT khóa mật khẩu cho Subdomain."
                    : "[Bảo mật] Đã TẮT khóa mật khẩu (truy cập thẳng qua Subdomain).");
            }
        }

        private void RefreshSecurityUiFromEnv()
        {
            if (_txtRemotePassword == null || _chkRemoteAuth == null) return;
            bool hasUnsavedDraft = !string.Equals((_txtRemotePassword.Text ?? "").Trim(), _savedRemotePassword ?? "", StringComparison.Ordinal);
            if (_txtRemotePassword.Focused || hasUnsavedDraft) return;

            bool authOn;
            string pw;
            ReadSecurityFromEnv(out authOn, out pw);

            _savedRemotePassword = pw ?? "";
            _suppressSecurityEvents = true;
            _chkRemoteAuth.Checked = authOn;
            _txtRemotePassword.Text = _savedRemotePassword;
            _suppressSecurityEvents = false;
            SyncSavePasswordButtonState();
            UpdateUiState();
        }

        private void ReadSecurityFromEnv(out bool remoteAuthEnabled, out string password)
        {
            remoteAuthEnabled = true;
            password = "";
            try
            {
                string envPath = Path.Combine(_appRoot, ".env");
                if (!File.Exists(envPath)) return;

                foreach (string rawLine in File.ReadAllLines(envPath, Encoding.UTF8))
                {
                    string line = rawLine.Trim().TrimStart('\uFEFF');
                    if (string.IsNullOrEmpty(line) || line.StartsWith("#")) continue;
                    int eq = line.IndexOf('=');
                    if (eq <= 0) continue;

                    string k = line.Substring(0, eq).Trim();
                    string v = line.Substring(eq + 1).Trim();
                    if (v.Length >= 2 && ((v.StartsWith("\"") && v.EndsWith("\"")) || (v.StartsWith("'") && v.EndsWith("'"))))
                    {
                        v = v.Substring(1, v.Length - 2).Replace("\\\"", "\"");
                    }

                    if (string.Equals(k, "APP_REMOTE_AUTH_ENABLED", StringComparison.OrdinalIgnoreCase))
                    {
                        remoteAuthEnabled = (v != "0");
                    }
                    else if (string.Equals(k, "APP_ACCESS_PASSWORD", StringComparison.OrdinalIgnoreCase))
                    {
                        password = v;
                    }
                }
            }
            catch { }
        }

        private void WriteSecurityToEnv(bool remoteAuthEnabled, string password)
        {
            try
            {
                string envPath = Path.Combine(_appRoot, ".env");
                List<string> lines = new List<string>();
                if (File.Exists(envPath))
                {
                    string rawContent = File.ReadAllText(envPath, Encoding.UTF8).TrimStart('\uFEFF');
                    string[] split = rawContent.Replace("\r\n", "\n").Split('\n');
                    lines.AddRange(split);
                    if (lines.Count > 0 && lines[lines.Count - 1] == "")
                    {
                        lines.RemoveAt(lines.Count - 1);
                    }
                }

                Dictionary<string, string> updates = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                updates["APP_REMOTE_AUTH_ENABLED"] = remoteAuthEnabled ? "1" : "0";
                updates["APP_ACCESS_PASSWORD"] = password ?? "";

                HashSet<string> replaced = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                for (int i = 0; i < lines.Count; i++)
                {
                    string trimmed = lines[i].Trim();
                    if (string.IsNullOrEmpty(trimmed) || trimmed.StartsWith("#")) continue;
                    int eq = trimmed.IndexOf('=');
                    if (eq <= 0) continue;
                    string k = trimmed.Substring(0, eq).Trim();
                    string newVal;
                    if (updates.TryGetValue(k, out newVal))
                    {
                        lines[i] = k + "=\"" + newVal.Replace("\"", "\\\"") + "\"";
                        replaced.Add(k);
                    }
                }

                foreach (KeyValuePair<string, string> kv in updates)
                {
                    if (!replaced.Contains(kv.Key))
                    {
                        lines.Add(kv.Key + "=\"" + kv.Value.Replace("\"", "\\\"") + "\"");
                    }
                }

                string finalOut = string.Join(Environment.NewLine, lines.ToArray()) + Environment.NewLine;
                File.WriteAllText(envPath, finalOut, new UTF8Encoding(false));
            }
            catch (Exception ex)
            {
                AppendLog("[LỖI GHI .ENV] " + ex.Message);
            }
        }

        private void CleanupResources()
        {
            _isExiting = true;
            if (_uiToolTip != null)
            {
                _uiToolTip.Dispose();
                _uiToolTip = null;
            }
            if (_saveFeedbackTimer != null)
            {
                _saveFeedbackTimer.Stop();
                _saveFeedbackTimer.Dispose();
                _saveFeedbackTimer = null;
            }
            if (_healthTimer != null)
            {
                _healthTimer.Stop();
                _healthTimer.Dispose();
                _healthTimer = null;
            }
            if (_trayIcon != null)
            {
                _trayIcon.Visible = false;
                _trayIcon.Dispose();
                _trayIcon = null;
            }
            if (_iconRunning != null) { _iconRunning.Dispose(); _iconRunning = null; }
            if (_iconBusy != null) { _iconBusy.Dispose(); _iconBusy = null; }
            if (_iconStopped != null) { _iconStopped.Dispose(); _iconStopped = null; }
        }

        private LauncherPrefs LoadPrefs()
        {
            try
            {
                if (File.Exists(_prefsPath))
                {
                    string json = File.ReadAllText(_prefsPath, Encoding.UTF8);
                    JavaScriptSerializer ser = new JavaScriptSerializer();
                    LauncherPrefs loaded = ser.Deserialize<LauncherPrefs>(json);
                    if (loaded != null) return loaded;
                }
            }
            catch { }
            return new LauncherPrefs();
        }

        private void SavePrefs()
        {
            try
            {
                string dir = Path.GetDirectoryName(_prefsPath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }
                JavaScriptSerializer ser = new JavaScriptSerializer();
                File.WriteAllText(_prefsPath, ser.Serialize(_prefs), Encoding.UTF8);
            }
            catch { }
        }

        private static string ResolveNodeExecutable()
        {
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string rawDir in pathEnv.Split(';'))
            {
                string dir = rawDir.Trim().Trim('"');
                if (string.IsNullOrEmpty(dir)) continue;
                try
                {
                    string candidate = Path.Combine(dir, "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }

            string[] fallbacks = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "nodejs", "node.exe"),
                @"C:\Program Files\nodejs\node.exe"
            };
            foreach (string fb in fallbacks)
            {
                if (File.Exists(fb)) return fb;
            }
            return null;
        }

        internal static GraphicsPath CreateRoundedPath(RectangleF bounds, float radius)
        {
            float d = Math.Max(1f, radius * 2f);
            GraphicsPath path = new GraphicsPath();
            path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
            path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
            path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
            path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }
    }
}
