using CleaningSuite.Domain.Common;

namespace CleaningSuite.Domain.Activity;

/// <summary>
/// One append-only line in the activity log: who changed what, when, with the values before and after.
/// Nothing edits or deletes an entry, and it outlives the thing it describes (a deleted work order keeps its history).
/// </summary>
public class ActivityEntry : BaseDocument
{
    public const string SubjectWorkOrder = "WorkOrder";
    /// <summary>A sign-in: the subject is the <see cref="ActivitySession"/>.</summary>
    public const string SubjectSession = "Session";

    /// <summary>
    /// What the entry is about: "WorkOrder" for work order changes with their values, or the area of any other change a
    /// person made through the app, such as "Invoice", "Employee" or "Company".
    /// </summary>
    public string SubjectType { get; set; } = SubjectWorkOrder;
    public Guid SubjectId { get; set; }
    /// <summary>The API call behind an entry that is not a work order change, such as "POST /api/v1/admin/invoices/{id}/void".</summary>
    public string? Request { get; set; }
    /// <summary>For a sign-in: the browser and device, such as "Chrome on Windows".</summary>
    public string? Device { get; set; }
    /// <summary>The visit the entry is about, by its scheduled start, when every change concerns one visit.</summary>
    public DateTime? VisitStartUtc { get; set; }
    public DateTime OccurredUtc { get; set; }
    public ActivityActorSnapshot Actor { get; set; } = new();
    /// <summary>A stable key such as "WorkOrder.Created" or "Visit.Cancelled".</summary>
    public string Action { get; set; } = string.Empty;
    /// <summary>A short sentence for people, such as "Cancelled visit".</summary>
    public string Summary { get; set; } = string.Empty;
    public string? Reason { get; set; }
    public List<ActivityChange> Changes { get; set; } = new();
}

/// <summary>The person or job behind an entry, copied at the time so renames and removals don't rewrite history.</summary>
public class ActivityActorSnapshot
{
    public const string KindSystem = "System";
    public const string KindPublic = "Public";

    public Guid? EmployeeId { get; set; }
    public string Name { get; set; } = KindSystem;
    /// <summary>admin, manager, employee, partner, Public or System.</summary>
    public string Role { get; set; } = KindSystem;
    /// <summary>The sign-in (<see cref="ActivitySession"/>) the action was made in, when known.</summary>
    public Guid? SessionId { get; set; }

    public ActivityActorSnapshot Copy() => new() { EmployeeId = EmployeeId, Name = Name, Role = Role, SessionId = SessionId };
}

/// <summary>One field of one stored record. Before is null for an added record and After is null for a removed one.</summary>
public class ActivityChange
{
    public const string KindAdded = "Added";
    public const string KindChanged = "Changed";
    public const string KindRemoved = "Removed";

    /// <summary>Which part of the work order: "Work order", "Visit", "Assignment" and so on.</summary>
    public string Record { get; set; } = string.Empty;
    public Guid RecordId { get; set; }
    public string Kind { get; set; } = KindChanged;
    public string Field { get; set; } = string.Empty;
    public string? Before { get; set; }
    public string? After { get; set; }
    public DateTime? VisitStartUtc { get; set; }
}
