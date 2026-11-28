using System.Linq.Expressions;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Domain.Bookings;
using CleaningSuite.Domain.Partners;
using CleaningSuite.Domain.QualityCycle;
using MediatR;

namespace CleaningSuite.Application.WorkQueue;

public static class WorkQueueViews
{
    public const string NeedsAction = "needs-action";
    public const string Scheduled = "scheduled";
    public const string InProgress = "in-progress";
    public const string Completed = "completed";
    public const string Cancelled = "cancelled";

    public static readonly string[] All = [NeedsAction, Scheduled, InProgress, Completed, Cancelled];

    public static bool IsKnown(string? view) => view is not null && All.Contains(view);
}

public static class WorkQueueLimits
{
    /// <summary>Deepest offset served. Each source reads skip+take rows, so this bounds the merge window.</summary>
    public const int MaxSkip = 10_000;

    /// <summary>How far back company-shift history is read for Completed, In progress and Cancelled.</summary>
    public const int ShiftHistoryDays = 180;

    /// <summary>How far ahead company-shift occurrences are read for Scheduled and Needs action.</summary>
    public const int ShiftFutureDays = 30;
}

/// <summary>
/// One place for all bookings. Needs action waits for an employee; Scheduled is accepted or assigned work;
/// In progress has started and not finished; Completed means the work is done, however it was ended;
/// Cancelled is kept apart from Completed.
/// </summary>
public static class WorkQueueRules
{
    public static Expression<Func<Booking, bool>> BookingIn(string view) => view switch
    {
        WorkQueueViews.NeedsAction => b => b.Status == Booking.StatusNew || (b.Status == Booking.StatusConfirmed && b.EmployeeId == null),
        WorkQueueViews.Scheduled => b => b.Status == Booking.StatusConfirmed && b.EmployeeId != null,
        // Bookings have no stored in-progress state, so this view is empty for them.
        WorkQueueViews.Completed => b => b.Status == Booking.StatusCompleted,
        WorkQueueViews.Cancelled => b => b.Status == Booking.StatusCancelled,
        _ => b => false,
    };

    /// <summary>
    /// The view of a partner visit. Completion is derived from its quality forms, because a finished visit is not
    /// stored as completed. Returns null for statuses the queue does not show.
    /// </summary>
    public static string? PartnerView(PartnerCleaningRequest request, IReadOnlyList<QualityCycleForm> forms)
    {
        if (request.Status == PartnerCleaningRequest.StatusCancelled) return WorkQueueViews.Cancelled;
        if (request.Status is PartnerCleaningRequest.StatusRequested or PartnerCleaningRequest.StatusOffered) return WorkQueueViews.NeedsAction;
        if (request.Status != PartnerCleaningRequest.StatusAccepted) return null;
        var live = forms.Where(f => f.ShiftDeletedUtc is null).ToArray();
        if (live.Length > 0 && live.All(f => f.IsSubmitted)) return WorkQueueViews.Completed;
        return live.Any(f => f.StartedAtUtc.HasValue) ? WorkQueueViews.InProgress : WorkQueueViews.Scheduled;
    }

    /// <summary>
    /// The view of one company-shift occurrence. Completed needs a submitted form from every assigned employee, the same
    /// rule invoicing uses. A future occurrence without an employee is Needs action; one with an employee is Scheduled.
    /// Once its window has ended, an unstarted occurrence needs action even when it has an assignee.
    /// </summary>
    public static string ShiftView(ShiftVisitRosterEntry visit, IReadOnlyList<QualityCycleForm> occurrenceForms, DateTime nowUtc)
    {
        if (visit.IsCancelled) return WorkQueueViews.Cancelled;
        var submitted = occurrenceForms.Where(f => f.IsSubmitted).Select(f => f.EmployeeId).ToHashSet();
        var assigned = visit.EmployeeIds;
        var done = assigned.Count > 0 ? assigned.All(submitted.Contains) : submitted.Count > 0;
        if (done) return WorkQueueViews.Completed;
        if (occurrenceForms.Any(f => f.StartedAtUtc.HasValue)) return WorkQueueViews.InProgress;
        if (visit.Occurrence.EndUtc < nowUtc || assigned.Count == 0) return WorkQueueViews.NeedsAction;
        return WorkQueueViews.Scheduled;
    }

    /// <summary>The work state shown on an occurrence: the same view the queue uses, or null for a cancelled visit.</summary>
    public static string? OccurrenceWorkStatus(ShiftVisitRosterEntry visit, IReadOnlyList<QualityCycleForm> occurrenceForms, DateTime nowUtc) =>
        visit.IsCancelled ? null : ShiftView(visit, occurrenceForms, nowUtc);

    /// <summary>
    /// A deactivated shift's future occurrences that are still waiting for work are cancelled, so they no longer count as
    /// Needs action or Scheduled work. Work already in progress or completed keeps its view, and past occurrences keep
    /// the view they were given, so history is not rewritten.
    /// </summary>
    public static string ActiveShiftView(bool shiftIsActive, string view, DateTime occurrenceStartUtc, DateTime nowUtc) =>
        !shiftIsActive && occurrenceStartUtc >= nowUtc && view is WorkQueueViews.NeedsAction or WorkQueueViews.Scheduled
            ? WorkQueueViews.Cancelled : view;

    /// <summary>Scheduled work that has already started its window and has no started form reads "Not started".</summary>
    public static string ShiftLabel(ShiftVisitRosterEntry visit, string view, DateTime nowUtc) => view switch
    {
        WorkQueueViews.NeedsAction when visit.Occurrence.EndUtc < nowUtc => "Overdue · not started",
        WorkQueueViews.NeedsAction => "Unassigned",
        WorkQueueViews.Scheduled when visit.EmployeeIds.Count > 0 && visit.Occurrence.StartUtc >= nowUtc => "Scheduled",
        WorkQueueViews.Scheduled => "Not started",
        WorkQueueViews.InProgress => "In progress",
        WorkQueueViews.Completed => "Completed",
        WorkQueueViews.Cancelled => "Cancelled",
        _ => view,
    };

    public static string BookingLabel(Booking booking) => booking.Status switch
    {
        Booking.StatusNew => "New booking",
        Booking.StatusConfirmed when booking.EmployeeId is null => "Unassigned",
        Booking.StatusConfirmed => "Confirmed",
        Booking.StatusCompleted => "Completed",
        Booking.StatusCancelled => "Cancelled",
        _ => booking.Status,
    };

    public static string PartnerLabel(PartnerCleaningRequest request, string view) => view switch
    {
        WorkQueueViews.NeedsAction when request.Status == PartnerCleaningRequest.StatusOffered => "Awaiting acceptance",
        WorkQueueViews.NeedsAction => "Unassigned",
        WorkQueueViews.Scheduled => "Scheduled",
        WorkQueueViews.InProgress => "In progress",
        WorkQueueViews.Completed => "Completed",
        WorkQueueViews.Cancelled => "Cancelled",
        _ => request.Status,
    };
}

/// <summary>DateFrom/DateTo are inclusive tenant-local dates (yyyy-MM-dd). Assignee is an employee id; partner requests have no assignee and are left out when it is set.</summary>
/// <param name="IncludeBookings">False for managers: public bookings are an administrator's work, so they are never read.</param>
public record WorkQueueQuery(string View, string Source, string? Search, int Skip, int Take, string? DateFrom = null, string? DateTo = null, string? Assignee = null, bool UnassignedOnly = false, bool IncludeBookings = true) : IRequest<WorkQueuePage>;

public record WorkQueueItem(
    string Source,
    Guid Id,
    string Reference,
    string CustomerName,
    string ScheduledLocal,
    string Status,
    string StateLabel,
    string? AssigneeName,
    string Href,
    WorkQueueVisit? Visit = null,
    string? Service = null,
    int? DurationMinutes = null);

/// <summary>
/// What the office needs to assign or move a company-shift visit straight from the queue: the same identity and
/// versions the Scheduler sends. Set on shift items only.
/// </summary>
public record WorkQueueVisit(
    Guid ShiftId,
    DateTime StartUtc,
    DateTime EndUtc,
    DateTime? OriginalStartUtc,
    Guid? ExceptionId,
    Guid? ExtraExceptionId,
    int? Status,
    Guid? VisitEmployeeId,
    string RosterVersion,
    Guid? AssignmentVersion,
    bool IsBranchMain,
    string? BranchName,
    string? CleaningType,
    string? Notes,
    Guid? OfferedEmployeeId,
    int OfferRevision);

public record WorkQueuePage(
    string View,
    string Source,
    IReadOnlyList<WorkQueueItem> Items,
    int Total,
    IReadOnlyDictionary<string, int> Counts);

public interface IWorkQueueReader
{
    Task<WorkQueuePage> ReadAsync(WorkQueueQuery query, CancellationToken ct = default);
}

public sealed class WorkQueueHandler(IWorkQueueReader reader) : IRequestHandler<WorkQueueQuery, WorkQueuePage>
{
    public Task<WorkQueuePage> Handle(WorkQueueQuery request, CancellationToken ct) => reader.ReadAsync(request, ct);
}
