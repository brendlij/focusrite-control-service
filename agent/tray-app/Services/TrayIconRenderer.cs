using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Color = System.Drawing.Color;
using Pen = System.Drawing.Pen;

namespace FocusriteTray.Services;

public enum TrayVisualState
{
    Connected,
    Disconnected,
    Connecting,
    Warning,
    Error,
}

public sealed class TrayIconRenderer : IDisposable
{
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool DestroyIcon(IntPtr hIcon);

    private readonly Dictionary<string, Icon> _cache = new();

    public Icon GetIcon(TrayVisualState state, int animationFrame = 0, bool altActive = false)
    {
        string key = $"{state}_{(state == TrayVisualState.Connecting ? animationFrame % 4 : 0)}_{(altActive ? 1 : 0)}";
        if (_cache.TryGetValue(key, out var cached)) return cached;

        var icon = RenderIcon(state, animationFrame, altActive);
        _cache[key] = icon;
        return icon;
    }

    private static Icon RenderIcon(TrayVisualState state, int frame, bool altActive)
    {
        using var bmp = new Bitmap(32, 32);
        using var g = Graphics.FromImage(bmp);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.Clear(Color.Transparent);

        // Dark Scarlett chassis backdrop circle
        using (var bgBrush = new SolidBrush(Color.FromArgb(245, 24, 26, 31)))
        {
            g.FillEllipse(bgBrush, 2, 2, 28, 28);
        }

        Color ringColor = state switch
        {
            TrayVisualState.Connected => altActive ? Color.FromArgb(255, 245, 158, 11) : Color.FromArgb(255, 16, 185, 129),
            TrayVisualState.Connecting => Color.FromArgb(255, 56, 189, 248),
            TrayVisualState.Warning => Color.FromArgb(255, 245, 158, 11),
            TrayVisualState.Error => Color.FromArgb(255, 239, 68, 68),
            _ => Color.FromArgb(255, 113, 113, 122),
        };

        // Focusrite Gain-Halo inspired outer ring
        using (var pen = new Pen(ringColor, 3.2f) { StartCap = LineCap.Round, EndCap = LineCap.Round })
        {
            if (state == TrayVisualState.Connecting)
            {
                float startAngle = (frame % 4) * 90f;
                g.DrawArc(pen, 4, 4, 24, 24, startAngle, 210);
            }
            else
            {
                g.DrawEllipse(pen, 4, 4, 24, 24);
            }
        }

        // Center glyph
        using var centerBrush = new SolidBrush(Color.White);
        if (state == TrayVisualState.Error)
        {
            using var errPen = new Pen(Color.FromArgb(255, 252, 165, 165), 2.5f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
            g.DrawLine(errPen, 12, 12, 20, 20);
            g.DrawLine(errPen, 20, 12, 12, 20);
        }
        else if (state == TrayVisualState.Warning)
        {
            using var warnPen = new Pen(Color.FromArgb(255, 253, 224, 71), 2.6f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
            g.DrawLine(warnPen, 16, 10, 16, 18);
            g.FillEllipse(new SolidBrush(Color.FromArgb(255, 253, 224, 71)), 14.5f, 20.5f, 3, 3);
        }
        else
        {
            // Minimalist gain knob pointer
            g.FillEllipse(new SolidBrush(Color.FromArgb(255, 48, 52, 62)), 10, 10, 12, 12);
            using var tickPen = new Pen(ringColor, 2.2f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
            g.DrawLine(tickPen, 16, 16, altActive ? 20 : 12, 12);
        }

        IntPtr hIcon = bmp.GetHicon();
        try
        {
            return (Icon)Icon.FromHandle(hIcon).Clone();
        }
        finally
        {
            DestroyIcon(hIcon);
        }
    }

    public ImageSource CreateWindowIcon()
    {
        using var icon = RenderIcon(TrayVisualState.Connected, 0, altActive: false);
        var src = Imaging.CreateBitmapSourceFromHIcon(icon.Handle, Int32Rect.Empty, BitmapSizeOptions.FromEmptyOptions());
        src.Freeze();
        return src;
    }

    public void Dispose()
    {
        foreach (var icon in _cache.Values) icon.Dispose();
        _cache.Clear();
    }
}
