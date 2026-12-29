using CleaningSuite.Application.Activity;
using CleaningSuite.Domain.Activity;
using CleaningSuite.Domain.Common;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Invoicing;
using CleaningSuite.Domain.QualityCycle;
using CleaningSuite.Domain.Shifts;
using Marten;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CleaningSuite.Infrastructure.Activity;

/// <summary>
/// Writes one activity entry per work order for every save that changes it or one of its records. It runs inside
/// SaveChanges, so the entry commits in the same transaction as the change: no change without its entry, and a
/// failed save leaves none. Who did it, and the action's name, come from <see cref="ActivityScope"/>.
/// Not seen here: Marten bulk inserts, patches and DeleteWhere, which bypass the unit of work.
/// </summary>
public sealed class WorkOrderActivityListener : DocumentSessionListenerBase
{
    public const string WorkOrderRecord = "Work order";
    internal const int MaxValueLength = 500;

    private static readonly HashSet<string> IgnoredFields = new(StringComparer.Ordinal)
    {
        nameof(BaseDocument.Id), nameof(BaseDocument.CreatedUtc), nameof(BaseDocument.UpdatedUtc), nameof(BaseDocument.Version),
        // The secret part of a public quality form link.
        nameof(QualityCycleForm.Token),
    };

    private static readonly ITracked[] TrackedRecords =
    [
        new Tracked<Shift>(WorkOrderRecord, x => x.Id, _ => null),
        new Tracked<ShiftAssignment>("Assignment", x => x.ShiftId, _ => null),
        new Tracked<ShiftOccurrenceException>("Visit", x => x.ShiftId, x => x.OriginalStartUtc ?? x.StartUtc),
        new Tracked<ShiftOccurrenceAssignment>("Visit assignees", x => x.ShiftId, x => x.OriginalStartUtc),
        new Tracked<CancelledVisit>("Cancelled visit", x => x.ShiftId, x => x.StartUtc),
        new Tracked<VisitCleaningChoice>("Visit cleaning type", x => x.ShiftId, x => x.OriginalStartUtc),
        new Tracked<ShiftBillingProfile>("Pricing", x => x.ShiftId, _ => null),
        new Tracked<SpecialPayAgreement>("Special pay", x => x.ShiftId, x => x.VisitOriginalStartUtc),
        new Tracked<QualityCycleForm>("Visit work", x => x.ShiftId, x => x.ShiftOccurrenceUtc),
    ];

    public override async Task BeforeSaveChangesAsync(IDocumentSession session, CancellationToken token)
    {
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
        if (changes.Count == 0) return;

        var scope = ActivityScope.Current;
        var now = DateTime.UtcNow;
        foreach (var group in changes.GroupBy(x => x.Subject))
        {
            var list = group.Select(x => x.Change).ToList();
            var (action, summary) = Name(scope, list);
            var visits = list.Select(x => x.VisitStartUtc).Distinct().ToList();
            session.Insert(new ActivityEntry
            {
                SubjectType = ActivityEntry.SubjectWorkOrder, SubjectId = group.Key, OccurredUtc = now,
                VisitStartUtc = visits.Count == 1 ? visits[0] : null,
                Actor = new ActivityActorSnapshot { EmployeeId = scope.Actor.EmployeeId, Name = scope.Actor.Name, Role = scope.Actor.Role },
                Action = action, Summary = summary, Reason = scope.Reason, Changes = list,
                CreatedUtc = now, UpdatedUtc = now,
            });
            ActivityScope.NoteLogged();
        }
    }

    private static (string Action, string Summary) Name(ActivityScope.State scope, List<ActivityChange> changes)
    {
        if (scope.Action is not null) return (scope.Action, scope.Summary ?? scope.Action);
        bool WorkOrder(string kind) => changes.Any(c => c.Record == WorkOrderRecord && c.Kind == kind);
        if (WorkOrder(ActivityChange.KindAdded)) return ("WorkOrder.Created", "Created work order");
        if (WorkOrder(ActivityChange.KindRemoved)) return ("WorkOrder.Deleted", "Deleted work order");
        return ("WorkOrder.Changed", "Changed work order");
    }

    private interface ITracked
    {
        bool HasPending(IDocumentSession session);
        Task CollectAsync(IDocumentSession session, IQuerySession stored, List<(Guid, ActivityChange)> into, CancellationToken token);
    }

    private sealed class Tracked<T>(string record, Func<T, Guid> subject, Func<T, DateTime?> visit) : ITracked where T : BaseDocument
    {
        public bool HasPending(IDocumentSession session) =>
            session.PendingChanges.UpdatesFor<T>().Any() || session.PendingChanges.InsertsFor<T>().Any() || session.PendingChanges.DeletionsFor<T>().Any();

        public async Task CollectAsync(IDocumentSession session, IQuerySession stored, List<(Guid, ActivityChange)> into, CancellationToken token)
        {
            var saved = session.PendingChanges.UpdatesFor<T>().Concat(session.PendingChanges.InsertsFor<T>())
                .GroupBy(x => x.Id).Select(x => x.Last()).ToList();
            var deleted = session.PendingChanges.DeletionsFor<T>().ToList();
            var ids = saved.Select(x => x.Id).Concat(deleted.Select(x => x.Id).OfType<Guid>()).Distinct().ToArray();
            var before = (await stored.LoadManyAsync<T>(token, ids)).ToDictionary(x => x.Id);
            var serializer = session.DocumentStore.Options.Serializer();

            foreach (var after in saved)
            {
                before.TryGetValue(after.Id, out var old);
                var oldFields = old is null ? null : Fields(serializer.ToJson(old));
                var newFields = Fields(serializer.ToJson(after));
                var kind = old is null ? ActivityChange.KindAdded : ActivityChange.KindChanged;
                Add(into, subject(after), after.Id, kind, visit(after) ?? (old is null ? null : visit(old)), oldFields, newFields);
            }
            foreach (var deletion in deleted)
            {
                if (deletion.Id is not Guid id) continue;
                var old = before.GetValueOrDefault(id) ?? deletion.Document as T;
                if (old is null) continue;
                Add(into, subject(old), id, ActivityChange.KindRemoved, visit(old), Fields(serializer.ToJson(old)), null);
            }
        }

        private void Add(List<(Guid, ActivityChange)> into, Guid subjectId, Guid recordId, string kind, DateTime? visitStart,
            Dictionary<string, string?>? before, Dictionary<string, string?>? after)
        {
            if (subjectId == Guid.Empty) return;
            var names = (before?.Keys ?? Enumerable.Empty<string>()).Union(after?.Keys ?? Enumerable.Empty<string>()).Order(StringComparer.Ordinal);
            foreach (var name in names)
            {
                var was = before?.GetValueOrDefault(name);
                var now = after?.GetValueOrDefault(name);
                if (was == now) continue;
                if (kind != ActivityChange.KindChanged && IsEmpty(was) && IsEmpty(now)) continue;
                into.Add((subjectId, new ActivityChange
                {
                    Record = record, RecordId = recordId, Kind = kind, Field = name, Before = was, After = now, VisitStartUtc = visitStart,
                }));
            }
        }
    }

    private static bool IsEmpty(string? value) => value is null or "" or "[]" or "{}";

    /// <summary>Flattens a stored document into "Path.To.Field" → compact text. Lists are kept whole.</summary>
    public static Dictionary<string, string?> Fields(string json)
    {
        using var reader = new JsonTextReader(new StringReader(json)) { DateParseHandling = DateParseHandling.None };
        var root = JToken.ReadFrom(reader);
        var fields = new Dictionary<string, string?>(StringComparer.Ordinal);
        if (root is JObject o)
            foreach (var property in o.Properties())
                if (!IgnoredFields.Contains(property.Name) && !property.Name.StartsWith('$')) Flatten(property.Value, property.Name, fields);
        return fields;
    }

    private static void Flatten(JToken token, string path, Dictionary<string, string?> into)
    {
        if (token is JObject o && o.HasValues)
        {
            foreach (var property in o.Properties())
                if (!property.Name.StartsWith('$')) Flatten(property.Value, $"{path}.{property.Name}", into);
            return;
        }
        string? text = token.Type switch
        {
            JTokenType.Null or JTokenType.Undefined => null,
            JTokenType.String => token.Value<string>(),
            _ => token.ToString(Formatting.None),
        };
        if (text is { Length: > MaxValueLength }) text = text[..MaxValueLength] + "…";
        into[path] = text;
    }
}
