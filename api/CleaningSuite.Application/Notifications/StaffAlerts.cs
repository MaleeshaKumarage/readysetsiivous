namespace CleaningSuite.Application.Notifications;

/// <summary>
/// Sends an office alert (bell and push) in its own transaction, after the action it reports has been saved.
/// Never throws: a booking, signature or request is never refused because its alert could not be sent.
/// Recipients and wording follow StaffAlertCopy; each person's notification settings are respected.
/// </summary>
public interface IStaffAlerts
{
    Task SendAsync(string kind, string key, string? detail, CancellationToken ct = default);
}

/// <summary>
/// Sends one employee an alert about their own records (bell and push), in its own transaction after the action is saved.
/// Never throws; the person's notification settings are respected.
/// </summary>
public interface IEmployeeAlerts
{
    Task SendAsync(Guid employeeId, string kind, string key, string? detail, CancellationToken ct = default);
}

/// <summary>Office alert kinds raised by events outside the visit work itself.</summary>
public static class OfficeAlerts
{
    public const string BookingNew = "StaffBookingNew";
    public const string BookingCancelled = "StaffBookingCancelled";
    public const string AgreementSigned = "StaffAgreementSigned";
    public const string VisitOfferAccepted = "StaffVisitOfferAccepted";
    public const string PartnerKeyRequest = "StaffPartnerKeyRequest";
    public const string PartnerChangeRequested = "StaffPartnerChangeRequested";
    public const string ExpenseSubmitted = "StaffExpenseSubmitted";

    /// <summary>Example: "RSS-2026-000042: Home cleaning, 15 Dec 12:00, Matti Virtanen."</summary>
    public static string BookingText(string number, string? service, string localDate, string localTime, string? customer)
    {
        var day = DateOnly.TryParseExact(localDate, "yyyy-MM-dd", out var date) ? date.ToString("d MMM", System.Globalization.CultureInfo.GetCultureInfo("en-GB")) : localDate;
        var parts = new[] { service?.Trim(), $"{day} {localTime}".Trim(), customer?.Trim() }.Where(p => !string.IsNullOrWhiteSpace(p));
        return $"{number}: {string.Join(", ", parts)}.";
    }

    /// <summary>A partner's message, shortened for an alert.</summary>
    public static string Quote(string text, int max = 140)
    {
        var flat = string.Join(' ', text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return flat.Length <= max ? $"\"{flat}\"" : $"\"{flat[..(max - 1)].TrimEnd()}…\"";
    }
}
