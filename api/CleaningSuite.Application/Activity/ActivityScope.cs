using CleaningSuite.Domain.Activity;

namespace CleaningSuite.Application.Activity;

/// <summary>
/// Who is acting and what they are doing, for the activity log. The API sets the person once per request; a
/// service may name its action with <see cref="Describe"/>. The value flows with the async call, so a save
/// made anywhere below picks it up. With nothing set, the change is logged as made by System.
/// </summary>
public static class ActivityScope
{
    public sealed record State(ActivityActorSnapshot Actor, string? Action = null, string? Summary = null, string? Reason = null);

    private static readonly AsyncLocal<State?> CurrentState = new();
    private static readonly AsyncLocal<Trail?> CurrentTrail = new();

    /// <summary>Counts the entries one API call wrote, so the call itself is not logged a second time.</summary>
    public sealed class Trail
    {
        private int _logged;
        private readonly List<ActivityChange> _changes = new();
        public int Logged => _logged;
        internal void Note() => Interlocked.Increment(ref _logged);

        /// <summary>Field changes saved during the call to records other than work orders (employees, customers, invoices).</summary>
        public IReadOnlyList<ActivityChange> Changes { get { lock (_changes) return _changes.ToList(); } }
        internal void Add(IEnumerable<ActivityChange> changes) { lock (_changes) _changes.AddRange(changes); }
    }

    /// <summary>Whether a call is being followed, so a save knows its field changes have somewhere to go.</summary>
    public static bool HasTrail => CurrentTrail.Value is not null;

    /// <summary>Adds field changes to the current call's entry.</summary>
    public static void NoteChanges(IEnumerable<ActivityChange> changes) => CurrentTrail.Value?.Add(changes);

    /// <summary>Starts counting the entries written below this point of the call.</summary>
    public static Trail BeginTrail() => CurrentTrail.Value = new Trail();

    /// <summary>Notes that an entry was written for the current call.</summary>
    public static void NoteLogged() => CurrentTrail.Value?.Note();

    public static State Current => CurrentState.Value ?? new State(new ActivityActorSnapshot());

    /// <summary>Acts as this person until the returned handle is disposed.</summary>
    public static IDisposable BeginActor(ActivityActorSnapshot actor) => Push(new State(actor));

    /// <summary>A background job: logged as System with the job's name.</summary>
    public static IDisposable BeginSystem(string jobName) =>
        Push(new State(new ActivityActorSnapshot { Name = $"System ({jobName})", Role = ActivityActorSnapshot.KindSystem }));

    /// <summary>Names the action for saves made until the handle is disposed. The person stays the same.</summary>
    public static IDisposable Describe(string action, string summary, string? reason = null) =>
        Push(Current with { Action = action, Summary = summary, Reason = string.IsNullOrWhiteSpace(reason) ? null : reason.Trim() });

    /// <summary>
    /// Names the action only when nothing outside has named it yet, so the outermost action wins: a partner request
    /// that creates a work order stays "Accepted partner request", not the inner "Created work order".
    /// </summary>
    public static IDisposable DescribeUnlessNamed(string action, string summary, string? reason = null) =>
        Current.Action is null ? Describe(action, summary, reason) : Push(Current);

    private static IDisposable Push(State state)
    {
        var previous = CurrentState.Value;
        CurrentState.Value = state;
        return new Restore(previous);
    }

    private sealed class Restore(State? previous) : IDisposable
    {
        private bool _done;
        public void Dispose()
        {
            if (_done) return;
            _done = true;
            CurrentState.Value = previous;
        }
    }
}
