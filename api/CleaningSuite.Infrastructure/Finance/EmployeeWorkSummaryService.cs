using System.Net;
using CleaningSuite.Application.Common;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Finance;
using CleaningSuite.Application.Tenants;
using Microsoft.Extensions.Logging;

namespace CleaningSuite.Infrastructure.Finance;

public sealed record EmployeeWorkSummaryFile(string FileName, byte[] Content);
public sealed record EmployeeWorkSummarySent(string SentTo, string FileName);

/// <summary>Thrown when a summary cannot be emailed: the employee has no usable address, or email is not working. The message is safe to show.</summary>
public sealed class EmployeeWorkSummaryEmailException(string message) : Exception(message);

/// <summary>Makes an employee's own work summary for a month, to download or to email to that employee's profile address.</summary>
public class EmployeeWorkSummaryService(FinanceLedgerService ledger, IEmployeeRepository employees, ITenantProfileRepository profiles,
    ITenantContext tenant, IEmailSender email, TimeProvider clock, ILogger<EmployeeWorkSummaryService> logger)
{
    /// <summary>The PDF, or null when the month has no work by this person.</summary>
    public async Task<EmployeeWorkSummaryFile?> RenderAsync(int year, int month, Guid personId, CancellationToken ct)
    {
        var data = await ledger.MonthAsync(year, month, ct);
        if (data.People.FirstOrDefault(p => p.EmployeeId == personId) is not { } person) return null;
        var profile = await profiles.GetAsync(tenant.TenantId, ct);
        var bytes = EmployeeWorkSummaryPdfRenderer.Render(data, personId, profile?.CompanyName ?? "", profile?.TimeZoneId ?? "Europe/Helsinki", clock.GetUtcNow().UtcDateTime);
        return bytes is null ? null : new(EmployeeWorkSummaryPdfRenderer.FileName(data, person), bytes);
    }

    /// <summary>Emails the PDF to the email on the employee's profile. Null when the month has no work by this person.</summary>
    public async Task<EmployeeWorkSummarySent?> SendAsync(int year, int month, Guid personId, CancellationToken ct)
    {
        var employee = await employees.GetByIdAsync(personId, ct);
        var address = employee?.Email?.Trim() ?? "";
        if (employee is not null && (address.Length == 0 || address.Length > 254 || !new System.ComponentModel.DataAnnotations.EmailAddressAttribute().IsValid(address)))
            throw new EmployeeWorkSummaryEmailException($"{employee.FirstName} {employee.LastName}".Trim() + " has no valid email on their profile. Add one, then send again.");
        if (await RenderAsync(year, month, personId, ct) is not { } file || employee is null) return null;

        var profile = await profiles.GetAsync(tenant.TenantId, ct);
        var from = string.IsNullOrWhiteSpace(profile?.CompanyName) ? "ReadySetSiivous" : profile!.CompanyName.Trim();
        var monthText = EmployeeWorkSummaryPdfRenderer.MonthText($"{year:0000}-{month:00}");
        var html = $"<p>Hello {WebUtility.HtmlEncode(employee.FirstName)},</p>"
            + $"<p>Your work summary for {WebUtility.HtmlEncode(monthText)} is attached: the addresses you worked at, the dates, the paid hours, and your pay with VAT.</p>"
            + $"<p>{WebUtility.HtmlEncode(from)}</p>";
        try
        {
            await email.SendAsync(address, $"Your work summary for {monthText}", html, [new EmailAttachment(file.FileName, file.Content)], ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Provider details stay in the server log; the office sees a plain message.
            logger.LogError(ex, "Work summary email to employee {EmployeeId} failed", personId);
            throw new EmployeeWorkSummaryEmailException("The email could not be sent. Check the email settings and try again.");
        }
        return new(address, file.FileName);
    }
}
