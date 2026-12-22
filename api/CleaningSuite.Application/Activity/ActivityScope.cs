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

    public static State Current => CurrentState.Value ?? new State(new ActivityActorSnapshot());

    /// <summary>Acts as this person until the returned handle is disposed.</summary>
    public static IDisposable BeginActor(ActivityActorSnapshot actor) => Push(new State(actor));

    /// <summary>A background job: logged as System with the job's name.</summary>
    public static IDisposable BeginSystem(string jobName) =>
        Push(new State(new ActivityActorSnapshot { Name = $"System ({jobName})", Role = ActivityActorSnapshot.KindSystem }));

    /// <summary>Names the action for saves made until the handle is disposed. The person stays the same.</summary>
    public static IDisposable Describe(string action, string summary, string? reason = null) =>
        Push(Current with { Action = action, Summary = summary, Reason = string.IsNullOrWhiteSpace(reason) ? null : reason.Trim() });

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
