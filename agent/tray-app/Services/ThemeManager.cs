using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Win32;

namespace FocusriteTray.Services;

public static class ThemeManager
{
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
    private const int DWMWA_BORDER_COLOR = 34;
    private const int DWMWA_CAPTION_COLOR = 35;
    private const int DWMWA_TEXT_COLOR = 36;
    private const int DWMWCP_ROUND = 2;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    public static string CurrentThemeMode { get; private set; } = "system";

    public static bool IsSystemLightTheme()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
            var value = key?.GetValue("AppsUseLightTheme");
            return value is int i && i > 0;
        }
        catch
        {
            return false;
        }
    }

    public static bool ShouldUseDark(string? themeMode = null) => (themeMode ?? CurrentThemeMode)?.ToLowerInvariant() switch
    {
        "dark" => true,
        "light" => false,
        _ => !IsSystemLightTheme(),
    };

    public static void ApplyTheme(string? themeMode)
    {
        CurrentThemeMode = string.IsNullOrWhiteSpace(themeMode) ? "system" : themeMode.ToLowerInvariant();
        bool dark = ShouldUseDark(CurrentThemeMode);
        var res = System.Windows.Application.Current.Resources;

        res["SurfaceBg"] = BrushOf(dark ? "#13151A" : "#F3F5F9");
        res["SidebarBg"] = BrushOf(dark ? "#181B22" : "#EAEFF5");
        res["CardBg"] = BrushOf(dark ? "#1D2028" : "#FFFFFF");
        res["CardBorder"] = BrushOf(dark ? "#2B303C" : "#DDE3EC");
        res["DividerBrush"] = BrushOf(dark ? "#262B36" : "#E6ECF4");
        res["PrimaryText"] = BrushOf(dark ? "#F3F6FA" : "#0F172A");
        res["SecondaryText"] = BrushOf(dark ? "#94A3B8" : "#5B6779");
        res["AccentBrush"] = BrushOf("#E11D48");
        res["AccentHoverBrush"] = BrushOf("#F43F5E");
        res["AccentSoftBrush"] = BrushOf(dark ? "#351622" : "#FFE4EA");
        res["SuccessBrush"] = BrushOf("#10B981");
        res["WarningBrush"] = BrushOf("#F59E0B");
        res["ControlBg"] = BrushOf(dark ? "#252934" : "#F1F5F9");
        res["ControlHoverBg"] = BrushOf(dark ? "#313746" : "#E2E8F0");
        res["InputBg"] = BrushOf(dark ? "#161920" : "#FFFFFF");
        res["TrackBg"] = BrushOf(dark ? "#303645" : "#CBD5E1");
        res["ScrollThumbBg"] = BrushOf(dark ? "#3B4254" : "#CBD5E1");
        res["ScrollThumbHoverBg"] = BrushOf(dark ? "#525C73" : "#94A3B8");

        foreach (Window win in System.Windows.Application.Current.Windows)
        {
            ApplyWindowChrome(win, dark);
        }
    }

    public static void ApplyWindowChrome(Window window, bool? forceDark = null)
    {
        var helper = new WindowInteropHelper(window);
        if (helper.Handle == IntPtr.Zero) return;
        bool isDark = forceDark ?? ShouldUseDark();

        int darkFlag = isDark ? 1 : 0;
        DwmSetWindowAttribute(helper.Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref darkFlag, sizeof(int));

        int corner = DWMWCP_ROUND;
        DwmSetWindowAttribute(helper.Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref corner, sizeof(int));

        // COLORREF is 0x00BBGGRR
        int captionColor = isDark ? 0x001A1513 : 0x00F9F5F3; // matches #13151A / #F3F5F9
        int textColor = isDark ? 0x00FAF6F3 : 0x002A170F;
        int borderColor = isDark ? 0x003C302B : 0x00ECE3DD;
        DwmSetWindowAttribute(helper.Handle, DWMWA_CAPTION_COLOR, ref captionColor, sizeof(int));
        DwmSetWindowAttribute(helper.Handle, DWMWA_TEXT_COLOR, ref textColor, sizeof(int));
        DwmSetWindowAttribute(helper.Handle, DWMWA_BORDER_COLOR, ref borderColor, sizeof(int));
    }

    private static SolidColorBrush BrushOf(string hex)
    {
        var brush = (SolidColorBrush)new BrushConverter().ConvertFromString(hex)!;
        brush.Freeze();
        return brush;
    }
}
