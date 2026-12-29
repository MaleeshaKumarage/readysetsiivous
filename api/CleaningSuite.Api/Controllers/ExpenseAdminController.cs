using CleaningSuite.Api.Activity;
using System.Globalization;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Expenses;
using CleaningSuite.Domain.Expenses;
using FluentValidation;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CleaningSuite.Api.Controllers;

/// <summary>Expenses for the tenant admin: review, add for anyone or the company, approve, reject, reimburse and reopen.</summary>
[ApiController]
[Route("api/v1/admin/expenses")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "admin")]
public class ExpenseAdminController(ExpenseService expenses) : ControllerBase
{
    /// <summary>Expenses by payment date, newest first. month (YYYY-MM) limits them to payments made in that month.</summary>
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] string? status, [FromQuery] Guid? employeeId, [FromQuery] string? month,
        [FromQuery] int skip = 0, [FromQuery] int take = 200, CancellationToken ct = default)
    {
        ExpenseStatus? parsedStatus = string.IsNullOrWhiteSpace(status) ? null
            : Enum.TryParse<ExpenseStatus>(status, true, out var s) && Enum.IsDefined(s) ? s : throw new ValidationException("Choose a valid status.");
        DateOnly? from = null, to = null;
        if (!string.IsNullOrWhiteSpace(month))
        {
            if (!DateOnly.TryParseExact(month + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var first))
                throw new ValidationException("Give the month as YYYY-MM.");
            from = first; to = first.AddMonths(1).AddDays(-1);
        }
        return Ok(await expenses.ListAsync(new ExpenseQuery(employeeId, parsedStatus, from, to, skip, take), ct));
    }

    /// <summary>Adds an approved expense for an employee (EmployeeId) or for the company itself (no EmployeeId).</summary>
    [Activity("Expense", "Added expense")]
    [HttpPost]
    [RequestSizeLimit(ExpenseForm.MaxRequestBytes)]
    public async Task<IActionResult> Create(CancellationToken ct)
    {
        var form = await Request.ReadFormAsync(ct);
        Guid? employeeId = form["EmployeeId"].ToString() is { Length: > 0 } text
            ? Guid.TryParse(text, out var id) ? id : throw new ValidationException("Choose an employee.") : null;
        return Ok(await expenses.CreateAsync(AdminName(), employeeId, ExpenseForm.Input(form), await ExpenseForm.ReceiptsAsync(form, ct), ct));
    }

    [Activity("Expense", "Edited expense")]
    [HttpPut("{id:guid}")]
    [RequestSizeLimit(ExpenseForm.MaxRequestBytes)]
    public async Task<IActionResult> Update(Guid id, CancellationToken ct)
    {
        var form = await Request.ReadFormAsync(ct);
        return Ok(await expenses.UpdateAsync(AdminName(), id, ExpenseForm.Version(form), ExpenseForm.Input(form), await ExpenseForm.ReceiptsAsync(form, ct), ct));
    }

    [Activity("Expense", "Approved expense")]
    [HttpPost("{id:guid}/approve")]
    public async Task<IActionResult> Approve(Guid id, [FromBody] ApproveBody body, CancellationToken ct) =>
        Ok(await expenses.ApproveAsync(AdminName(), id, body.Version, ParseOptional<ExpenseKind>(body.Kind, "Choose Company or Personal."),
            ParseOptional<ExpensePaidBy>(body.PaidBy, "Choose who paid."), body.Note, ct));

    [Activity("Expense", "Rejected expense")]
    [HttpPost("{id:guid}/reject")]
    public async Task<IActionResult> Reject(Guid id, [FromBody] ReasonBody body, CancellationToken ct) =>
        Ok(await expenses.RejectAsync(AdminName(), id, body.Version, body.Reason, ct));

    [Activity("Expense", "Marked expense reimbursed")]
    [HttpPost("{id:guid}/reimbursed")]
    public async Task<IActionResult> Reimbursed(Guid id, [FromBody] ReimbursedBody body, CancellationToken ct) =>
        Ok(await expenses.MarkReimbursedAsync(AdminName(), id, body.Version, body.ReimbursedOn, ct));

    [Activity("Expense", "Reopened expense")]
    [HttpPost("{id:guid}/reopen")]
    public async Task<IActionResult> Reopen(Guid id, [FromBody] ReasonBody body, CancellationToken ct) =>
        Ok(await expenses.ReopenAsync(AdminName(), id, body.Version, body.Reason, ct));

    [HttpGet("{id:guid}/receipts/{receiptId:guid}")]
    public async Task<IActionResult> Receipt(Guid id, Guid receiptId, CancellationToken ct)
    {
        var (content, type, name) = await expenses.ReadReceiptAsync(id, receiptId, null, ct);
        return ReceiptFile.Serve(this, content, type, name);
    }

    private string AdminName() => User.Identity?.Name is { Length: > 0 } name ? name : "Office";

    private static T? ParseOptional<T>(string? value, string message) where T : struct, Enum =>
        string.IsNullOrWhiteSpace(value) ? null : Enum.TryParse<T>(value, true, out var parsed) && Enum.IsDefined(parsed) ? parsed : throw new ValidationException(message);

    public sealed record ApproveBody(Guid Version, string? Kind, string? PaidBy, string? Note);
    public sealed record ReasonBody(Guid Version, string? Reason);
    public sealed record ReimbursedBody(Guid Version, DateOnly ReimbursedOn);
}
