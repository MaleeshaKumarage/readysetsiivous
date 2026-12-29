using CleaningSuite.Domain.Common;

namespace CleaningSuite.Domain.Activity;

/// <summary>
/// One sign-in: who, when they signed in, on what device, and when they were last active. The id comes from the
/// sign-in's own session in Keycloak, so a page reload or a new tab is the same session and a new sign-in is a new one.
/// </summary>
public class ActivitySession : BaseDocument
{
    public ActivityActorSnapshot Actor { get; set; } = new();
    public DateTime SignedInUtc { get; set; }
    public DateTime LastActiveUtc { get; set; }
    /// <summary>A short label such as "Chrome on Windows".</summary>
    public string Device { get; set; } = string.Empty;
}
