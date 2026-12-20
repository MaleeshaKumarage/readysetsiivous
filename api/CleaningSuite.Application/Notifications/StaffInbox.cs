namespace CleaningSuite.Application.Notifications;

/// <summary>The words an admin sees for each staff alert, in the inbox and in push.</summary>
public static class StaffAlertCopy
{
    public static bool Knows(string kind) => kind is "StaffPartnerAccepted" or "StaffPartnerOfferDeclined" or "StaffPartnerRequestChanged" or "StaffPartnerRequestCancelled" or "StaffVisitOfferDeclined"
        or "StaffVisitStarted" or "StaffVisitCompleted" or "StaffDailySummary"
        or "StaffVisitOfferAccepted" or "StaffPartnerKeyRequest" or "StaffPartnerChangeRequested"
        or "StaffBookingNew" or "StaffBookingCancelled" or "StaffAgreementSigned"
        or "StaffVisitNotStarted" or "StaffVisitRunningLate" or "StaffExpenseSubmitted";

    public static (string Title, string Body, string Link) For(string kind) => kind switch
    {
        "StaffPartnerAccepted" => ("Employee accepted partner work", "An employee accepted a partner cleaning. Open partner requests to check the plan.", "/admin/partner-requests/"),
        "StaffPartnerOfferDeclined" => ("Employee declined partner offer", "An employee declined a partner cleaning offer. Arrange another employee.", "/admin/partner-requests/"),
        "StaffPartnerRequestChanged" => ("Partner changed a request", "A partner changed a cleaning request. Review it in partner requests.", "/admin/partner-requests/"),
        "StaffPartnerRequestCancelled" => ("Partner cancelled a request", "A partner cancelled a cleaning request.", "/admin/partner-requests/"),
        "StaffVisitOfferDeclined" => ("Employee declined a visit", "An employee declined a visit offer. Assign another employee.", "/admin/shifts/"),
        "StaffVisitStarted" => ("Visit started", "A visit has started.", "/admin/shifts/"),
        "StaffVisitCompleted" => ("Visit finished", "A visit is finished.", "/admin/shifts/"),
        "StaffDailySummary" => ("Morning summary", "Good morning.", "/admin/work-queue/"),
        "StaffVisitNotStarted" => ("Visit not started", "A visit has not started an hour after its start time.", "/admin/shifts/"),
        "StaffVisitRunningLate" => ("Visit still running", "A visit is still running an hour after its scheduled end.", "/admin/shifts/"),
        "StaffVisitOfferAccepted" => ("Employee accepted a visit", "An employee accepted a visit offer.", "/admin/shifts/"),
        "StaffPartnerKeyRequest" => ("Partner asked for a key", "A partner asked for a key. Assign it in the Work queue.", "/admin/work-queue/"),
        "StaffPartnerChangeRequested" => ("Partner asked for a change", "A partner asked for a change. Answer it in the Work queue.", "/admin/work-queue/"),
        "StaffBookingNew" => ("New booking", "A customer booked a cleaning.", "/admin/bookings/"),
        "StaffBookingCancelled" => ("Booking cancelled", "A customer cancelled their booking.", "/admin/bookings/"),
        "StaffAgreementSigned" => ("Agreement signed", "Everyone has signed an agreement.", "/admin/agreements/"),
        "StaffExpenseSubmitted" => ("Expense to review", "An employee added an expense to review.", "/admin/expenses/"),
        _ => ("Notification", "Open the admin app to review it.", "/admin/"),
    };

    /// <summary>Where an alert opens for this person. Managers cannot open the admin app, so admin pages map to the manager area.</summary>
    public static string PathFor(string link, bool manager) =>
        !manager || !link.StartsWith("/admin", StringComparison.Ordinal) ? link
        : link.StartsWith("/admin/partner-requests", StringComparison.Ordinal) ? "/manager/partner-requests/"
        : link.StartsWith("/admin/work-queue", StringComparison.Ordinal) ? "/manager/work-queue/" : "/manager/";
}

/// <summary>The words a person sees in the in-app inbox for their own work events (employees, and admins for new partner requests).</summary>
public static class WorkAlertCopy
{
    /// <summary>Events kept in the inbox. Visit reminders are time-bound push nudges and are not kept.</summary>
    public static bool Knows(string kind) => kind is "ShiftAssigned" or "ShiftRemoved" or "ShiftUpdated" or "ScheduleChanged"
        or "VisitOffer" or "PartnerOffer" or "WorkAutoAccepted" or "PartnerRequest" or "ExpenseDecided";

    public static (string Title, string Body, string Link) For(string kind) => kind switch
    {
        "ShiftAssigned" => ("Assigned to a work order", "You have been given a work order. Open My work orders for details.", "/me/shifts/"),
        "ShiftRemoved" => ("Removed from a work order", "A work order was taken off your schedule.", "/me/shifts/"),
        "VisitOffer" => ("Visit offer", "A visit is offered to you. Open your account to accept or decline it.", "/account/"),
        "PartnerOffer" => ("Partner cleaning offer", "A partner cleaning is offered to you. Open your account to review it.", "/account/"),
        "WorkAutoAccepted" => ("Work accepted automatically", "Cleaning was automatically accepted for you. Open My work orders for details.", "/me/shifts/"),
        "PartnerRequest" => ("New partner request", "A new partner cleaning request is ready for review.", "/admin/partner-requests/"),
        "ExpenseDecided" => ("Expense decided", "An expense you added has been decided. Open Expenses in My work orders for details.", "/me/shifts/?section=expenses"),
        _ => ("Work order changed", "A work order you are on has changed. Open My work orders for details.", "/me/shifts/"),
    };
}

public sealed record StaffInboxEntry(Guid Id, string Kind, string Title, string Body, string Link, DateTime CreatedUtc, bool Read);
public sealed record StaffInboxPage(int Unread, IReadOnlyList<StaffInboxEntry> Items);

public interface IStaffInbox
{
    Task<StaffInboxPage> ListAsync(Guid employeeId, CancellationToken ct = default);
    Task<bool> MarkReadAsync(Guid employeeId, Guid id, CancellationToken ct = default);
}
