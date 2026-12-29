using CleaningSuite.Api.Activity;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Expenses;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CleaningSuite.Api.Controllers;

/// <summary>An employee's own expenses: add one with a receipt, change or withdraw it while it waits, and see its status.</summary>
[ApiController]
[Route("api/v1/me/expenses")]
[Authorize(Policy = RealmRoleAuthorization.PolicyPrefix + "staff")]
public class MeExpensesController(ExpenseService expenses) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Own(CancellationToken ct) => Ok(await expenses.ListOwnAsync(Actor(), ct));

    [Activity("Expense", "Submitted expense")]
    [HttpPost]
    [RequestSizeLimit(ExpenseForm.MaxRequestBytes)]
    public async Task<IActionResult> Submit(CancellationToken ct)
    {
        // The actor is resolved before the body is read, so a caller without an employee record cannot make the server buffer an upload.
        var actor = Actor();
        var form = await Request.ReadFormAsync(ct);
        return Ok(await expenses.SubmitOwnAsync(actor, ExpenseForm.Input(form), await ExpenseForm.ReceiptsAsync(form, ct), ct));
    }

    [Activity("Expense", "Edited own expense")]
    [HttpPut("{id:guid}")]
    [RequestSizeLimit(ExpenseForm.MaxRequestBytes)]
    public async Task<IActionResult> Update(Guid id, CancellationToken ct)
    {
        var actor = Actor();
        var form = await Request.ReadFormAsync(ct);
        return Ok(await expenses.UpdateOwnAsync(actor, id, ExpenseForm.Version(form), ExpenseForm.Input(form), await ExpenseForm.ReceiptsAsync(form, ct), ct));
    }

    [Activity("Expense", "Withdrew expense")]
    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Withdraw(Guid id, [FromQuery] Guid version, CancellationToken ct)
    {
        await expenses.WithdrawOwnAsync(Actor(), id, version, ct);
        return NoContent();
    }

    [HttpGet("{id:guid}/receipts/{receiptId:guid}")]
    public async Task<IActionResult> Receipt(Guid id, Guid receiptId, CancellationToken ct)
    {
        var (content, type, name) = await expenses.ReadReceiptAsync(id, receiptId, Actor().EmployeeId, ct);
        return ReceiptFile.Serve(this, content, type, name);
    }

    private ExpenseActor Actor()
    {
        var employee = StaffActor.RequireActive(HttpContext);
        return new ExpenseActor(employee.Id, $"{employee.FirstName} {employee.LastName}".Trim());
    }
}

internal static class ReceiptFile
{
    /// <summary>Served as a download with no caching or sniffing, so a stored file is never rendered inline in the app's origin.</summary>
    public static IActionResult Serve(ControllerBase controller, byte[] content, string contentType, string fileName)
    {
        controller.Response.Headers["Cache-Control"] = "private, no-store";
        controller.Response.Headers["X-Content-Type-Options"] = "nosniff";
        return controller.File(content, contentType, fileName);
    }
}
