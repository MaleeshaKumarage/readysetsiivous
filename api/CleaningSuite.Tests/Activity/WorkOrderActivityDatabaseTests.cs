using CleaningSuite.Application.Activity;
using CleaningSuite.Domain.Activity;
using CleaningSuite.Domain.QualityCycle;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Tests.QualityCycle;
using Marten;
using Microsoft.Extensions.DependencyInjection;

namespace CleaningSuite.Tests.Activity;

[Collection("Database integration")]
public class WorkOrderActivityDatabaseTests
{
    private static readonly ActivityActorSnapshot Admin = new() { EmployeeId = Guid.NewGuid(), Name = "Anna Admin", Role = "admin" };

    [QualityCycleDatabaseFact]
    public async Task Creating_a_work_order_logs_who_created_it_and_its_fields()
    {
        await using var f = await Fixture.Create();
        var shift = new Shift { Name = "Office weekly", IsActive = true };
        using (ActivityScope.BeginActor(Admin)) await f.Save(s => s.Store(shift));

        var entry = Assert.Single(await f.Entries(shift.Id));
        Assert.Equal("WorkOrder.Created", entry.Action);
        Assert.Equal("Created work order", entry.Summary);
        Assert.Equal("Anna Admin", entry.Actor.Name);
        Assert.Equal(Admin.EmployeeId, entry.Actor.EmployeeId);
        var name = Assert.Single(entry.Changes, c => c.Field == nameof(Shift.Name));
        Assert.Equal(ActivityChange.KindAdded, name.Kind);
        Assert.Null(name.Before);
        Assert.Equal("Office weekly", name.After);
        Assert.DoesNotContain(entry.Changes, c => c.Field is "Id" or "UpdatedUtc" or "CreatedUtc" or "Version");
    }

    [QualityCycleDatabaseFact]
    public async Task Editing_a_work_order_logs_only_the_fields_that_changed_with_before_and_after()
    {
        await using var f = await Fixture.Create();
        var shift = new Shift { Name = "Office weekly", IsActive = true };
        await f.Save(s => s.Store(shift));

        using (ActivityScope.BeginActor(Admin))
        using (ActivityScope.Describe("WorkOrder.Renamed", "Renamed work order"))
        {
            await f.Save(async s =>
            {
                var loaded = (await s.LoadAsync<Shift>(shift.Id))!;
                loaded.Name = "Office fortnightly";
                loaded.UpdatedUtc = DateTime.UtcNow.AddMinutes(5);
                s.Store(loaded);
            });
        }

        var entry = (await f.Entries(shift.Id)).Last();
        Assert.Equal("WorkOrder.Renamed", entry.Action);
        Assert.Equal("Renamed work order", entry.Summary);
        var change = Assert.Single(entry.Changes);
        Assert.Equal(ActivityChange.KindChanged, change.Kind);
        Assert.Equal("Work order", change.Record);
        Assert.Equal(nameof(Shift.Name), change.Field);
        Assert.Equal("Office weekly", change.Before);
        Assert.Equal("Office fortnightly", change.After);
    }

    [QualityCycleDatabaseFact]
    public async Task A_save_that_changes_nothing_but_timestamps_adds_no_entry()
    {
        await using var f = await Fixture.Create();
        var shift = new Shift { Name = "Office weekly" };
        await f.Save(s => s.Store(shift));
        await f.Save(async s =>
        {
            var loaded = (await s.LoadAsync<Shift>(shift.Id))!;
            loaded.UpdatedUtc = DateTime.UtcNow.AddHours(1);
            s.Store(loaded);
        });
        Assert.Single(await f.Entries(shift.Id));
    }

    [QualityCycleDatabaseFact]
    public async Task Cancelling_a_visit_is_one_entry_with_its_reason_visit_and_both_records()
    {
        await using var f = await Fixture.Create();
        var shift = new Shift { Name = "Branch main" };
        var start = new DateTime(2027, 1, 14, 8, 0, 0, DateTimeKind.Utc);
        var visit = new ShiftOccurrenceException { ShiftId = shift.Id, StartUtc = start, EndUtc = start.AddHours(2), Status = ShiftOccurrenceExceptionStatus.Extra, Reason = "Extra visit" };
        await f.Save(s => { s.Store(shift); s.Store(visit); });

        using (ActivityScope.BeginActor(Admin))
        using (ActivityScope.Describe("Visit.Cancelled", "Cancelled visit", "  Customer asked  "))
        {
            await f.Save(s =>
            {
                s.Delete<ShiftOccurrenceException>(visit.Id);
                s.Store(CancelledVisit.From(visit, ShiftOccurrenceExceptionStatus.CustomerCancelled, "Customer asked", DateTime.UtcNow));
            });
        }

        var entry = (await f.Entries(shift.Id)).Last();
        Assert.Equal("Visit.Cancelled", entry.Action);
        Assert.Equal("Customer asked", entry.Reason);
        Assert.Equal(start, entry.VisitStartUtc);
        Assert.Contains(entry.Changes, c => c.Record == "Visit" && c.Kind == ActivityChange.KindRemoved && c.Field == "Reason" && c.Before == "Extra visit");
        Assert.Contains(entry.Changes, c => c.Record == "Cancelled visit" && c.Kind == ActivityChange.KindAdded);
    }

    [QualityCycleDatabaseFact]
    public async Task Deleting_a_work_order_by_id_keeps_what_it_was()
    {
        await using var f = await Fixture.Create();
        var shift = new Shift { Name = "Gone soon" };
        await f.Save(s => s.Store(shift));
        await f.Save(s => s.Delete<Shift>(shift.Id));

        var entry = (await f.Entries(shift.Id)).Last();
        Assert.Equal("WorkOrder.Deleted", entry.Action);
        Assert.Equal("System", entry.Actor.Name);
        Assert.Contains(entry.Changes, c => c.Field == nameof(Shift.Name) && c.Before == "Gone soon" && c.After is null);
    }

    [QualityCycleDatabaseFact]
    public async Task A_save_that_fails_leaves_no_entry()
    {
        await using var f = await Fixture.Create();
        var shift = new Shift { Name = "Contested" };
        await f.Save(s => s.Store(shift));

        await using var first = f.Store.LightweightSession(f.Tenant);
        await using var second = f.Store.LightweightSession(f.Tenant);
        var a = (await first.LoadAsync<Shift>(shift.Id))!;
        var b = (await second.LoadAsync<Shift>(shift.Id))!;
        b.Name = "Saved first"; second.Store(b); await second.SaveChangesAsync();
        a.Name = "Stale write"; first.Store(a);
        await Assert.ThrowsAnyAsync<Exception>(() => first.SaveChangesAsync());

        var entries = await f.Entries(shift.Id);
        Assert.Equal(2, entries.Count);
        Assert.DoesNotContain(entries.SelectMany(e => e.Changes), c => c.After == "Stale write");
    }

    [QualityCycleDatabaseFact]
    public async Task Entries_stay_in_the_tenant_of_the_change()
    {
        await using var f = await Fixture.Create();
        var shift = new Shift { Name = "Tenant A" };
        await f.Save(s => s.Store(shift));

        await using var other = f.Store.QuerySession("activity-other-" + Guid.NewGuid().ToString("N"));
        Assert.Empty(await other.Query<ActivityEntry>().Where(e => e.SubjectId == shift.Id).ToListAsync());
        Assert.Single(await f.Entries(shift.Id));
    }

    [QualityCycleDatabaseFact]
    public async Task A_quality_form_link_token_is_never_copied_into_the_log()
    {
        await using var f = await Fixture.Create();
        var shift = new Shift { Name = "Checked" };
        var form = new QualityCycleForm { ShiftId = shift.Id, Token = "secret-link-token", ShiftOccurrenceUtc = new DateTime(2027, 1, 2, 8, 0, 0, DateTimeKind.Utc) };
        await f.Save(s => { s.Store(shift); s.Store(form); });

        var entry = Assert.Single(await f.Entries(shift.Id));
        Assert.Contains(entry.Changes, c => c.Record == "Visit work");
        Assert.DoesNotContain(entry.Changes, c => c.Field == nameof(QualityCycleForm.Token) || c.After == "secret-link-token");
    }

    [QualityCycleDatabaseFact]
    public async Task Each_work_order_touched_by_one_save_gets_its_own_entry()
    {
        await using var f = await Fixture.Create();
        var one = new Shift { Name = "One" };
        var two = new Shift { Name = "Two" };
        await f.Save(s => s.Store(one, two));
        Assert.Single(await f.Entries(one.Id));
        Assert.Single(await f.Entries(two.Id));
    }

    private sealed class Fixture : IAsyncDisposable
    {
        public required ServiceProvider Provider;
        public required IDocumentStore Store;
        public string Tenant = "activity-" + Guid.NewGuid().ToString("N");

        public static async Task<Fixture> Create()
        {
            var connection = Environment.GetEnvironmentVariable("QC_TEST_CONNECTION_STRING")!;
            var services = new ServiceCollection();
            services.AddLogging();
            services.AddTestMarten(connection, databaseSchemaName: "activity_" + Guid.NewGuid().ToString("N"));
            var provider = services.BuildServiceProvider();
            var store = provider.GetRequiredService<IDocumentStore>();
            await store.Storage.ApplyAllConfiguredChangesToDatabaseAsync();
            return new Fixture { Provider = provider, Store = store };
        }

        public Task Save(Action<IDocumentSession> change) => Save(s => { change(s); return Task.CompletedTask; });

        public async Task Save(Func<IDocumentSession, Task> change)
        {
            await using var session = Store.LightweightSession(Tenant);
            await change(session);
            await session.SaveChangesAsync();
        }

        public async Task<List<ActivityEntry>> Entries(Guid shiftId)
        {
            await using var query = Store.QuerySession(Tenant);
            return (await query.Query<ActivityEntry>().Where(e => e.SubjectId == shiftId).OrderBy(e => e.OccurredUtc).ToListAsync()).ToList();
        }

        public async ValueTask DisposeAsync() => await Provider.DisposeAsync();
    }
}
