using CleaningSuite.Application.Activity;
using CleaningSuite.Domain.Activity;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Invoicing;
using Marten;

namespace CleaningSuite.Infrastructure.Activity;

/// <summary>
/// Notes the fields an API call changes on employees, customers, branches and invoices, with their values before and
/// after, so that call's activity entry shows them. Work orders keep their own listener and entries. Saves outside an
/// API call (background jobs) are not followed here.
/// </summary>
public sealed class RecordChangeListener : DocumentSessionListenerBase
{
    private static readonly WorkOrderActivityListener.ITracked[] TrackedRecords =
    [
        new WorkOrderActivityListener.Tracked<Employee>("Employee", x => x.Id, _ => null),
        new WorkOrderActivityListener.Tracked<Company>("Customer", x => x.Id, _ => null),
        new WorkOrderActivityListener.Tracked<Branch>("Branch", x => x.Id, _ => null),
        new WorkOrderActivityListener.Tracked<Invoice>("Invoice", x => x.Id, _ => null),
    ];

    public override async Task BeforeSaveChangesAsync(IDocumentSession session, CancellationToken token)
    {
        if (!ActivityScope.HasTrail) return;
        var changes = new List<(Guid Subject, ActivityChange Change)>();
        IQuerySession? stored = null;
        try
        {
            foreach (var tracked in TrackedRecords)
            {
                if (!tracked.HasPending(session)) continue;
                stored ??= session.DocumentStore.QuerySession(session.TenantId);
                await tracked.CollectAsync(session, stored, changes, token);
            }
        }
        finally
        {
            if (stored is not null) await stored.DisposeAsync();
        }
        if (changes.Count > 0) ActivityScope.NoteChanges(changes.Select(x => x.Change));
    }
}
