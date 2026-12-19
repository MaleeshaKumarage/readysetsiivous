namespace CleaningSuite.Application.Notifications;

/// <summary>
/// The events a person can switch on or off in their profile. Keys are the push and inbox kinds the app sends.
/// Employee events go to active employees; staff events go to administrators and managers.
/// </summary>
public static class NotificationEvents
{
    public const string CleanerGroup = "Employee";
    public const string StaffGroup = "Staff";

    /// <param name="AdminOnly">Office work managers do not do (public bookings, agreements): shown and sent to administrators only.</param>
    public sealed record Definition(string Key, string Group, string Label, string Description, bool EmailAvailable, bool AdminOnly = false);

    public static readonly IReadOnlyList<Definition> All =
    [
        new("ShiftAssigned", CleanerGroup, "Assigned to a shift", "A visit or shift is given to you.", false),
        new("ShiftRemoved", CleanerGroup, "Removed from a shift", "A visit or shift is taken off your schedule.", false),
        new("ShiftUpdated", CleanerGroup, "Shift changed", "Times or details of a shift you are on have changed.", false),
        new("VisitOffer", CleanerGroup, "Visit offer", "A visit is offered to you to accept or decline.", false),
        new("PartnerOffer", CleanerGroup, "Partner cleaning offer", "A partner cleaning is offered to you to approve.", false),
        new("WorkAutoAccepted", CleanerGroup, "Work accepted automatically", "Work was accepted for you because automatic acceptance is on.", false),
        new("ExpenseDecided", CleanerGroup, "Expense decided", "An expense you added was approved, rejected or reimbursed.", false),
        new("PartnerRequest", StaffGroup, "New partner request", "A partner has sent a cleaning request to review.", false),
        new("StaffPartnerAccepted", StaffGroup, "Employee accepted partner work", "An employee accepted a partner cleaning.", false),
        new("StaffPartnerOfferDeclined", StaffGroup, "Employee declined partner offer", "An employee declined a partner cleaning offer.", false),
        new("StaffPartnerRequestChanged", StaffGroup, "Partner changed a request", "A partner changed a cleaning request.", false),
        new("StaffPartnerRequestCancelled", StaffGroup, "Partner cancelled a request", "A partner cancelled a cleaning request.", false),
        new("StaffVisitOfferDeclined", StaffGroup, "Employee declined a visit", "An employee declined a visit offer.", false),
        new("StaffVisitStarted", StaffGroup, "Visit started", "A cleaner started a visit.", false),
        new("StaffVisitCompleted", StaffGroup, "Visit finished", "A cleaner finished a visit.", false),
        new("StaffVisitNotStarted", StaffGroup, "Visit not started", "Nobody has started an assigned visit an hour after its start time.", false),
        new("StaffVisitRunningLate", StaffGroup, "Visit still running", "A visit is still not finished an hour after its scheduled end.", false),
        new("StaffVisitOfferAccepted", StaffGroup, "Employee accepted a visit", "An employee accepted a visit offer.", false),
        new("StaffPartnerKeyRequest", StaffGroup, "Partner asked for a key", "A partner asked for a key to be picked up or returned.", false),
        new("StaffPartnerChangeRequested", StaffGroup, "Partner asked for a change", "A partner asked staff to change a property or a cleaning.", false),
        new("StaffBookingNew", StaffGroup, "New booking", "A customer booked a cleaning on the website.", false, AdminOnly: true),
        new("StaffBookingCancelled", StaffGroup, "Booking cancelled", "A customer cancelled their booking.", false, AdminOnly: true),
        new("StaffAgreementSigned", StaffGroup, "Agreement signed", "Everyone has signed an agreement.", false, AdminOnly: true),
        new("StaffExpenseSubmitted", StaffGroup, "Expense to review", "An employee added an expense for the office to review.", false, AdminOnly: true),
        new("StaffDailySummary", StaffGroup, "Morning summary", "Each morning: today's visits, visits without a cleaner, and what needs action.", false),
    ];

    public static bool IsScheduleKind(string kind) => kind is "ShiftAssigned" or "ShiftRemoved" or "ShiftUpdated" or "ScheduleChanged";

    /// <summary>Alerts queued before the split were sent as "ScheduleChanged"; they count as a shift change.</summary>
    public static string Normalize(string kind) => kind == "ScheduleChanged" ? "ShiftUpdated" : kind;

    public static IEnumerable<Definition> For(bool cleaner, bool staff, bool admin = true) =>
        All.Where(e => (cleaner && e.Group == CleanerGroup) || (staff && e.Group == StaffGroup && (admin || !e.AdminOnly)));

    /// <summary>True for alerts that go to administrators only.</summary>
    public static bool IsAdminOnly(string kind) => All.Any(e => e.Key == kind && e.AdminOnly);
}
