namespace CleaningSuite.Application.Activity;

/// <summary>Turns a browser's user agent into a short label such as "Chrome on Windows" or "Safari on iPhone".</summary>
public static class DeviceLabel
{
    public static string From(string? userAgent)
    {
        var ua = userAgent ?? "";
        if (ua.Length == 0) return "Unknown device";
        var system = Has(ua, "iPhone") ? "iPhone" : Has(ua, "iPad") ? "iPad" : Has(ua, "Android") ? "Android"
            : Has(ua, "Windows") ? "Windows" : Has(ua, "Mac OS X") || Has(ua, "Macintosh") ? "Mac" : Has(ua, "CrOS") ? "Chromebook"
            : Has(ua, "Linux") ? "Linux" : null;
        var browser = Has(ua, "Edg/") || Has(ua, "EdgA/") || Has(ua, "EdgiOS/") ? "Edge" : Has(ua, "SamsungBrowser/") ? "Samsung Internet"
            : Has(ua, "OPR/") ? "Opera" : Has(ua, "Firefox/") || Has(ua, "FxiOS/") ? "Firefox"
            : Has(ua, "Chrome/") || Has(ua, "CriOS/") ? "Chrome" : Has(ua, "Safari/") ? "Safari" : null;
        return (browser, system) switch
        {
            (null, null) => "Unknown device",
            (null, _) => system!,
            (_, null) => browser,
            _ => $"{browser} on {system}",
        };
    }

    private static bool Has(string ua, string part) => ua.Contains(part, StringComparison.OrdinalIgnoreCase);
}
