using CleaningSuite.Domain.Common;

namespace CleaningSuite.Domain.Employees;

/// <summary>Staff member. KeycloakUserId links the login to this document.</summary>
public class Employee : BaseDocument
{
    public const string RoleAdmin = "admin";
    public const string RoleEmployee = "employee";
    public const string RoleManager = "manager";
    public const string RolePartner = "partner";
    public static bool IsWorkRole(string role) => role is RoleAdmin or RoleEmployee or RoleManager;

    public string KeycloakUserId { get; set; } = "";
    public string? KeycloakIdentityKey => string.IsNullOrWhiteSpace(KeycloakUserId) ? null : KeycloakUserId;
    public DateTime? InviteLastAttemptUtc { get; set; }
    public DateTime? InviteLastSentUtc { get; set; }
    public string? InviteError { get; set; }
    public bool AutoAcceptWork { get; set; } = true;
    // Set only when the person chooses a value themselves. Historical false values without it are migrated.
    public DateTime? AutoAcceptWorkChosenUtc { get; set; }
    public bool IdentitySyncPending { get; set; }
    public DateTime? InvitedAtUtc { get; set; }
    public string Email { get; set; } = "";
    public string FirstName { get; set; } = "";
    public string LastName { get; set; } = "";
    public string Phone { get; set; } = "";
    /// <summary>Finnish business ID (1234567-8) of a freelancer, a sole trader. Empty for an employee without one.</summary>
    public string BusinessId { get; set; } = "";
    public string Role { get; set; } = RoleEmployee;
    public Guid? PartnerCompanyId { get; set; }
    public bool IsActive { get; set; } = true;
    // Existing documents default to denied. Rollout access is an explicit data grant.
    public bool? ShiftCalendarEnabled { get; set; }
    public bool CanUseShiftCalendar => IsActive && !IdentitySyncPending && Role == RoleAdmin
        && ShiftCalendarEnabled == true;
    public List<ShiftCalendarAccessChange> ShiftCalendarAccessChanges { get; set; } = new();
    public string? ColorHex { get; set; }
    public List<string> Skills { get; set; } = new();
    public List<string> ServiceAreas { get; set; } = new();
    public decimal? PayRate { get; set; }
    /// <summary>
    /// Append-only pay rate history, so work is always paid at the rate in force when it was completed. Empty for a
    /// profile whose rate never changed: its <see cref="PayRate"/> then applies to all of its work.
    /// </summary>
    public List<PayRateChange> PayRateHistory { get; set; } = new();

    /// <summary>
    /// Changes the pay rate from <paramref name="nowUtc"/> on. Work completed before the change keeps the rate it was
    /// done at. The first rate set on a profile that never had one also covers its earlier work, so a missing rate
    /// can be filled in afterwards.
    /// </summary>
    public void SetPayRate(decimal? rate, DateTime nowUtc)
    {
        if (rate == PayRate) return;
        if (PayRateHistory.Count == 0)
        {
            if (PayRate is null) { PayRate = rate; return; }
            PayRateHistory.Add(new PayRateChange(DateTime.MinValue, PayRate));
        }
        PayRateHistory.Add(new PayRateChange(nowUtc, rate));
        PayRate = rate;
    }

    /// <summary>The pay rate in force at <paramref name="utc"/>; null when none was set then.</summary>
    public decimal? PayRateAt(DateTime utc) => PayRateHistory.Count == 0 ? PayRate
        : PayRateHistory.Where(c => c.EffectiveFromUtc <= utc).OrderBy(c => c.EffectiveFromUtc).LastOrDefault()?.Rate;
    public List<Certification> Certifications { get; set; } = new();
    public string? Notes { get; set; }

    /// <summary>Default weekly working hours. Keys: Monday..Sunday. Missing or null End means closed.</summary>
    public Dictionary<string, WorkHours> DefaultHours { get; set; } = new();
}

/// <summary>A pay rate (EUR per hour, excl. VAT) in force from <see cref="EffectiveFromUtc"/>.</summary>
public record PayRateChange(DateTime EffectiveFromUtc, decimal? Rate);

public record ShiftCalendarAccessChange(string AdminSubject, DateTime ChangedAtUtc, bool Enabled);

/// <summary>A qualification held by an employee, with an optional expiry for expiry alerts.</summary>
public class Certification
{
    public string Name { get; set; } = "";
    public DateTime? ExpiresAtUtc { get; set; }
}
