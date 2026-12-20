using System.Globalization;
using CleaningSuite.Application.Partners;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.QualityCycle;

namespace CleaningSuite.Application.Notifications;

/// <summary>
/// Tells admins and managers that a cleaner started or finished a visit, in the bell and by push.
/// Staged on the request's own session, so it is saved with the visit record or not at all.
/// </summary>
public static class VisitWorkAlerts
{
    public const string Started = "StaffVisitStarted";
    public const string Completed = "StaffVisitCompleted";

    /// <summary>Example detail: "Aino Korhonen at 16:05. Visit: Niemenkatu 7 A 28, 8 Dec 16:00."</summary>
    public static async Task StageAsync(IPushOutbox? push, IPartnerStore? store, string kind, QualityCycleForm form, DateTime atUtc, TimeZoneInfo zone, CancellationToken ct)
    {
        if (push is null || store is null) return;
        // An alert is a courtesy to the office: a cleaner's start or finish is never refused because it could not be prepared.
        try { await StageCoreAsync(push, store, kind, form, atUtc, zone, ct); }
        catch (Exception error) when (error is not OperationCanceledException) { }
    }

    private static async Task StageCoreAsync(IPushOutbox push, IPartnerStore store, string kind, QualityCycleForm form, DateTime atUtc, TimeZoneInfo zone, CancellationToken ct)
    {
        var branch = form.BranchId == Guid.Empty ? null : await store.Session.LoadAsync<Branch>(form.BranchId, ct);
        var time = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(atUtc, DateTimeKind.Utc), zone).ToString("HH:mm", CultureInfo.GetCultureInfo("en-GB"));
        var who = string.IsNullOrWhiteSpace(form.EmployeeName) ? "An employee" : form.EmployeeName.Trim();
        var detail = $"{who} at {time}. {VisitDetail.Describe(branch?.Name ?? form.ShiftName, form.ShiftOccurrenceUtc, zone)}".Trim();
        // The person who did the work is not told about it, even when they are an admin or manager.
        await push.StageStaffAlertAsync(store.Session, kind, form.Id.ToString("N"), new DateTimeOffset(DateTime.SpecifyKind(atUtc, DateTimeKind.Utc)), ct, detail, except: form.EmployeeId);
    }
}
