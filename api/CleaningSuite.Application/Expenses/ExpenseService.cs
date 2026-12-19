using CleaningSuite.Application.Common;
using CleaningSuite.Application.Companies;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Notifications;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Expenses;
using FluentValidation;

namespace CleaningSuite.Application.Expenses;

public class ExpenseConflictException(string message) : Exception(message);

public interface IExpenseRepository
{
    Task<Expense?> GetAsync(Guid id, CancellationToken ct);
    Task<IReadOnlyList<Expense>> ListAsync(ExpenseQuery query, CancellationToken ct);
    Task SaveAsync(Expense expense, CancellationToken ct);
    Task DeleteAsync(Guid id, CancellationToken ct);
}

/// <summary>Filters for listing expenses. PaidFrom and PaidTo are inclusive local dates.</summary>
public sealed record ExpenseQuery(Guid? EmployeeId = null, ExpenseStatus? Status = null, DateOnly? PaidFrom = null, DateOnly? PaidTo = null,
    int Skip = 0, int Take = 200);

/// <summary>Receipt files, stored per tenant and expense. Files are never served directly.</summary>
public interface IExpenseReceiptStore
{
    Task SaveAsync(Guid expenseId, ExpenseReceipt receipt, byte[] content, CancellationToken ct);
    Task<byte[]?> ReadAsync(Guid expenseId, ExpenseReceipt receipt, CancellationToken ct);
    Task DeleteAsync(Guid expenseId, ExpenseReceipt receipt);
}

/// <summary>Who is acting: the employee and the name recorded in the history.</summary>
public sealed record ExpenseActor(Guid EmployeeId, string Name);

/// <summary>What the form sends. For an expense of the company itself, Kind is Company and PaidBy is Company.</summary>
public sealed record ExpenseInput(DateOnly PaidOn, decimal AmountGross, decimal VatRatePercent, string Category, string? Description,
    ExpenseKind Kind, ExpensePaidBy PaidBy, Guid? CompanyId = null, Guid? BranchId = null);

public sealed record ReceiptUpload(byte[] Content, string? FileName);

public sealed record ExpenseDto(Guid Id, Guid? EmployeeId, string? EmployeeName, DateOnly PaidOn, decimal AmountGross, decimal VatRatePercent,
    decimal VatAmount, decimal NetAmount, string Category, string Description, string Kind, string PaidBy, Guid? CompanyId, Guid? BranchId,
    IReadOnlyList<ExpenseReceipt> Receipts, string Status, bool Reimbursable, string CreatedByName, string? DecisionNote, string? DecidedByName,
    DateTime? DecidedUtc, DateOnly? ReimbursedOn, IReadOnlyList<ExpenseChange> History, DateTime CreatedUtc, Guid Version);

/// <summary>
/// Expenses. Employees add their own with a receipt and choose Company or Personal; admins approve or reject them (and may correct the
/// choice), add expenses for anyone or for the company, mark reimbursements paid and reopen a decision. <see cref="Expense.PaidOn"/>
/// is the day the payment was made, often in an earlier month, and the ledger counts the expense in that month.
/// </summary>
public sealed class ExpenseService(IExpenseRepository expenses, IExpenseReceiptStore receipts, IUploadContentValidator uploads,
    IEmployeeRepository employees, ICompanyRepository companies, IBranchRepository branches, ITenantProfileRepository profiles,
    ITenantContext tenant, TimeProvider clock, IStaffAlerts? staffAlerts = null, IEmployeeAlerts? employeeAlerts = null)
{
    /// <summary>The alert kind an employee gets when an expense of theirs is approved, rejected, reimbursed or added for them.</summary>
    public const string DecidedAlert = "ExpenseDecided";

    public const int MaxReceipts = 5;
    public const long MaxReceiptBytes = 10L * 1024 * 1024;
    public const int MaxDescriptionLength = 500;
    public const decimal MaxAmount = 100_000m;
    /// <summary>How far back a payment date may go. Older receipts belong in last year's accounts, not here.</summary>
    public const int MaxMonthsBack = 24;
    public const string GoneMessage = "That expense no longer exists. Refresh the page.";
    public const string ChangedMessage = "This expense was changed by someone else. Refresh the page and try again.";

    // ---- Employee: own expenses ----

    public async Task<ExpenseDto> SubmitOwnAsync(ExpenseActor actor, ExpenseInput input, IReadOnlyList<ReceiptUpload> files, CancellationToken ct)
    {
        if (files.Count == 0) throw new ValidationException("Attach a photo or PDF of the receipt.");
        var expense = new Expense { EmployeeId = actor.EmployeeId, EmployeeName = actor.Name, CreatedByName = actor.Name, Status = ExpenseStatus.Submitted };
        await ApplyAsync(expense, input, ct);
        expense.History.Add(new(Now, actor.Name, "Submitted"));
        await StoreWithReceiptsAsync(expense, files, ct);
        if (staffAlerts is not null)
            await staffAlerts.SendAsync(OfficeAlerts.ExpenseSubmitted, expense.Id.ToString("N"), $"{actor.Name}: {Summary(expense)}", ct);
        return ToDto(expense);
    }

    public async Task<IReadOnlyList<ExpenseDto>> ListOwnAsync(ExpenseActor actor, CancellationToken ct) =>
        (await expenses.ListAsync(new ExpenseQuery(EmployeeId: actor.EmployeeId), ct)).Select(ToDto).ToList();

    /// <summary>Changes an own expense while it waits for a decision. New receipt files are added to the ones already attached.</summary>
    public async Task<ExpenseDto> UpdateOwnAsync(ExpenseActor actor, Guid id, Guid version, ExpenseInput input, IReadOnlyList<ReceiptUpload> files, CancellationToken ct)
    {
        var expense = await OwnAsync(actor, id, version, ct);
        RequireStatus(expense, ExpenseStatus.Submitted, "It can be changed only while it waits for a decision.");
        await ApplyAsync(expense, input, ct);
        expense.History.Add(new(Now, actor.Name, "Changed"));
        await StoreWithReceiptsAsync(expense, files, ct);
        return ToDto(expense);
    }

    /// <summary>Removes an own expense, with its receipts, while it waits for a decision.</summary>
    public async Task WithdrawOwnAsync(ExpenseActor actor, Guid id, Guid version, CancellationToken ct)
    {
        var expense = await OwnAsync(actor, id, version, ct);
        RequireStatus(expense, ExpenseStatus.Submitted, "Only an expense that waits for a decision can be withdrawn.");
        await expenses.DeleteAsync(expense.Id, ct);
        foreach (var receipt in expense.Receipts) await receipts.DeleteAsync(expense.Id, receipt);
    }

    /// <summary>One receipt file. With an employee id, only that employee's own expense is readable.</summary>
    public async Task<(byte[] Content, string ContentType, string FileName)> ReadReceiptAsync(Guid id, Guid receiptId, Guid? ownerId, CancellationToken ct)
    {
        var expense = await expenses.GetAsync(id, ct);
        if (expense is null || ownerId is { } owner && expense.EmployeeId != owner) throw new NotFoundException("Expense", id);
        var receipt = expense.Receipts.FirstOrDefault(r => r.Id == receiptId) ?? throw new NotFoundException("Receipt", receiptId);
        var content = await receipts.ReadAsync(expense.Id, receipt, ct) ?? throw new NotFoundException("Receipt", receiptId);
        var type = receipt.Extension switch { ".pdf" => "application/pdf", ".png" => "image/png", ".webp" => "image/webp", _ => "image/jpeg" };
        return (content, type, receipt.FileName);
    }

    // ---- Admin ----

    public async Task<IReadOnlyList<ExpenseDto>> ListAsync(ExpenseQuery query, CancellationToken ct) =>
        (await expenses.ListAsync(query with { Skip = Math.Max(0, query.Skip), Take = Math.Clamp(query.Take, 1, 500) }, ct)).Select(ToDto).ToList();

    /// <summary>
    /// An admin adds an expense for an employee (employeeId) or for the company itself (no employee). It is approved at once.
    /// A receipt is optional here: the office may add it later by editing after a reopen.
    /// </summary>
    public async Task<ExpenseDto> CreateAsync(string adminName, Guid? employeeId, ExpenseInput input, IReadOnlyList<ReceiptUpload> files, CancellationToken ct)
    {
        var expense = new Expense { CreatedByName = adminName, Status = ExpenseStatus.Approved, DecidedByName = adminName, DecidedUtc = Now };
        if (employeeId is { } id)
        {
            var employee = await employees.GetByIdAsync(id, ct);
            if (employee is null) throw new ValidationException("Choose an employee.");
            expense.EmployeeId = employee.Id;
            expense.EmployeeName = $"{employee.FirstName} {employee.LastName}".Trim() is { Length: > 0 } name ? name : employee.Email;
        }
        await ApplyAsync(expense, input, ct);
        expense.History.Add(new(Now, adminName, "Added and approved"));
        await StoreWithReceiptsAsync(expense, files, ct);
        await TellEmployeeAsync(expense, "Added and approved", ct);
        return ToDto(expense);
    }

    /// <summary>Changes an expense that waits for a decision (new or reopened). New receipt files are added.</summary>
    public async Task<ExpenseDto> UpdateAsync(string adminName, Guid id, Guid version, ExpenseInput input, IReadOnlyList<ReceiptUpload> files, CancellationToken ct)
    {
        var expense = await LoadAsync(id, version, ct);
        RequireStatus(expense, ExpenseStatus.Submitted, "Reopen it first to change it.");
        await ApplyAsync(expense, input, ct);
        expense.History.Add(new(Now, adminName, "Changed"));
        await StoreWithReceiptsAsync(expense, files, ct);
        return ToDto(expense);
    }

    /// <summary>
    /// Approves a submitted expense. The admin may correct the employee's choice of Company or Personal and who paid; a correction
    /// is written to the history so the employee sees it.
    /// </summary>
    public async Task<ExpenseDto> ApproveAsync(string adminName, Guid id, Guid version, ExpenseKind? kind, ExpensePaidBy? paidBy, string? note, CancellationToken ct)
    {
        var expense = await LoadAsync(id, version, ct);
        RequireStatus(expense, ExpenseStatus.Submitted, "It has already been decided.");
        var (newKind, newPaidBy) = Normalize(expense.EmployeeId.HasValue, kind ?? expense.Kind, paidBy ?? expense.PaidBy);
        var corrected = newKind != expense.Kind || newPaidBy != expense.PaidBy;
        if (corrected)
            expense.History.Add(new(Now, adminName, $"Changed from {Describe(expense.Kind, expense.PaidBy)} to {Describe(newKind, newPaidBy)}"));
        expense.Kind = newKind; expense.PaidBy = newPaidBy;
        Decide(expense, adminName, ExpenseStatus.Approved, Note(note, required: false));
        expense.History.Add(new(Now, adminName, "Approved"));
        await expenses.SaveAsync(expense, ct);
        await TellEmployeeAsync(expense, corrected ? $"Approved as {Describe(expense.Kind, expense.PaidBy)}" : "Approved", ct);
        return ToDto(expense);
    }

    public async Task<ExpenseDto> RejectAsync(string adminName, Guid id, Guid version, string? reason, CancellationToken ct)
    {
        var expense = await LoadAsync(id, version, ct);
        RequireStatus(expense, ExpenseStatus.Submitted, "It has already been decided.");
        Decide(expense, adminName, ExpenseStatus.Rejected, Note(reason, required: true));
        expense.History.Add(new(Now, adminName, "Rejected"));
        await expenses.SaveAsync(expense, ct);
        await TellEmployeeAsync(expense, $"Rejected: {expense.DecisionNote}", ct);
        return ToDto(expense);
    }

    /// <summary>Records that the company paid an employee back for an approved company expense they paid themselves.</summary>
    public async Task<ExpenseDto> MarkReimbursedAsync(string adminName, Guid id, Guid version, DateOnly reimbursedOn, CancellationToken ct)
    {
        var expense = await LoadAsync(id, version, ct);
        RequireStatus(expense, ExpenseStatus.Approved, "Only an approved expense can be marked reimbursed.");
        if (!expense.IsReimbursable) throw new ExpenseConflictException("Only a company expense the employee paid themselves is reimbursed.");
        var today = await TodayAsync(ct);
        if (reimbursedOn > today) throw new ValidationException("The reimbursement date cannot be in the future.");
        if (reimbursedOn < expense.PaidOn) throw new ValidationException("The reimbursement date cannot be before the payment date.");
        expense.Status = ExpenseStatus.Reimbursed;
        expense.ReimbursedOn = reimbursedOn;
        expense.UpdatedUtc = Now;
        expense.History.Add(new(Now, adminName, $"Reimbursed on {reimbursedOn:yyyy-MM-dd}"));
        await expenses.SaveAsync(expense, ct);
        await TellEmployeeAsync(expense, $"Reimbursed on {reimbursedOn.ToString("d MMM yyyy", System.Globalization.CultureInfo.GetCultureInfo("en-GB"))}", ct);
        return ToDto(expense);
    }

    /// <summary>
    /// Sends a decided expense back to waiting for a decision, so it can be corrected. A reimbursed expense stays as it is: money has
    /// been paid, so a correction is a new expense.
    /// </summary>
    public async Task<ExpenseDto> ReopenAsync(string adminName, Guid id, Guid version, string? reason, CancellationToken ct)
    {
        var expense = await LoadAsync(id, version, ct);
        if (expense.Status is not (ExpenseStatus.Approved or ExpenseStatus.Rejected))
            throw new ExpenseConflictException(expense.Status == ExpenseStatus.Reimbursed
                ? "A reimbursed expense cannot be reopened. Add a correcting expense instead."
                : "It is already waiting for a decision.");
        var why = Note(reason, required: true);
        expense.Status = ExpenseStatus.Submitted;
        expense.DecisionNote = null; expense.DecidedByName = null; expense.DecidedUtc = null;
        expense.UpdatedUtc = Now;
        expense.History.Add(new(Now, adminName, $"Reopened: {why}"));
        await expenses.SaveAsync(expense, ct);
        return ToDto(expense);
    }

    // ---- Alerts ----

    /// <summary>"Microfibre cloths, 12.55 € paid 14 Oct 2026."</summary>
    private static string Summary(Expense e) =>
        $"{e.Description}, {e.AmountGross.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture)} € paid {e.PaidOn.ToString("d MMM yyyy", System.Globalization.CultureInfo.GetCultureInfo("en-GB"))}.";

    /// <summary>Tells the employee what happened to their expense. Each decision is its own event, so a reopened and re-decided expense alerts again.</summary>
    private async Task TellEmployeeAsync(Expense expense, string what, CancellationToken ct)
    {
        if (employeeAlerts is null || expense.EmployeeId is not { } employeeId) return;
        await employeeAlerts.SendAsync(employeeId, DecidedAlert, $"{expense.Id:N}:{expense.History.Count}", $"{what}. {Summary(expense)}", ct);
    }

    // ---- Rules ----

    private DateTime Now => clock.GetUtcNow().UtcDateTime;

    private async Task<DateOnly> TodayAsync(CancellationToken ct)
    {
        var (_, zone) = await TenantTimeZone.LoadAsync(profiles, tenant, ct);
        return DateOnly.FromDateTime(TenantTimeZone.LocalDate(Now, zone));
    }

    private async Task ApplyAsync(Expense expense, ExpenseInput input, CancellationToken ct)
    {
        var today = await TodayAsync(ct);
        if (input.PaidOn > today) throw new ValidationException("The payment date cannot be in the future.");
        if (input.PaidOn < today.AddMonths(-MaxMonthsBack)) throw new ValidationException($"The payment date can be at most {MaxMonthsBack} months back.");
        if (input.AmountGross <= 0 || input.AmountGross > MaxAmount) throw new ValidationException($"Enter an amount between 0.01 and {MaxAmount:N0} EUR.");
        if (decimal.Round(input.AmountGross, 2) != input.AmountGross) throw new ValidationException("Enter the amount in euros and cents.");
        if (input.VatRatePercent < 0 || input.VatRatePercent > 100) throw new ValidationException("Enter a VAT rate between 0 and 100 %.");
        if (!ExpenseCategories.All.Contains(input.Category)) throw new ValidationException("Choose a category.");
        var description = (input.Description ?? "").Trim();
        if (description.Length == 0) throw new ValidationException("Say what the expense was for.");
        if (description.Length > MaxDescriptionLength) throw new ValidationException($"Keep the description to {MaxDescriptionLength} characters.");
        if (!Enum.IsDefined(input.Kind) || !Enum.IsDefined(input.PaidBy)) throw new ValidationException("Choose Company or Personal and who paid.");
        if (!expense.EmployeeId.HasValue && input.Kind == ExpenseKind.Personal)
            throw new ValidationException("An expense of the company itself is a company expense.");
        if (input.BranchId.HasValue && !input.CompanyId.HasValue) throw new ValidationException("Choose the customer for the property.");
        if (input.CompanyId is { } companyId)
        {
            if (await companies.GetAsync(companyId, ct) is null) throw new ValidationException("Choose a customer.");
            if (input.BranchId is { } branchId && (await branches.GetAsync(branchId, ct))?.CompanyId != companyId)
                throw new ValidationException("Choose a property of that customer.");
        }

        var (kind, paidBy) = Normalize(expense.EmployeeId.HasValue, input.Kind, input.PaidBy);
        expense.PaidOn = input.PaidOn;
        expense.AmountGross = input.AmountGross;
        expense.VatRatePercent = input.VatRatePercent;
        // The VAT inside a VAT-inclusive amount: gross × rate / (100 + rate), to the cent.
        expense.VatAmount = decimal.Round(input.AmountGross * input.VatRatePercent / (100 + input.VatRatePercent), 2, MidpointRounding.AwayFromZero);
        expense.NetAmount = input.AmountGross - expense.VatAmount;
        expense.Category = input.Category;
        expense.Description = description;
        expense.Kind = kind; expense.PaidBy = paidBy;
        expense.CompanyId = input.CompanyId; expense.BranchId = input.CompanyId.HasValue ? input.BranchId : null;
        expense.UpdatedUtc = Now;
    }

    /// <summary>A personal expense has no payer to settle; an expense of the company itself was paid by the company.</summary>
    private static (ExpenseKind, ExpensePaidBy) Normalize(bool hasEmployee, ExpenseKind kind, ExpensePaidBy paidBy) =>
        !hasEmployee ? (ExpenseKind.Company, ExpensePaidBy.Company)
        : kind == ExpenseKind.Personal ? (ExpenseKind.Personal, ExpensePaidBy.Employee)
        : (kind, paidBy);

    private static string Describe(ExpenseKind kind, ExpensePaidBy paidBy) => kind == ExpenseKind.Personal ? "a personal expense"
        : paidBy == ExpensePaidBy.Employee ? "a company expense paid by the employee" : "a company expense paid by the company";

    private async Task StoreWithReceiptsAsync(Expense expense, IReadOnlyList<ReceiptUpload> files, CancellationToken ct)
    {
        if (expense.Receipts.Count + files.Count > MaxReceipts) throw new ValidationException($"Attach up to {MaxReceipts} receipt files.");
        var added = new List<ExpenseReceipt>();
        foreach (var file in files)
        {
            if (file.Content.Length == 0) throw new ValidationException("Choose a non-empty receipt file.");
            if (file.Content.Length > MaxReceiptBytes) throw new UploadPayloadTooLargeException("Each receipt must be 10 MiB or smaller.");
        }
        var checkedFiles = files.Select(f => (File: f, Extension: ReceiptExtension(f.Content))).ToArray();
        try
        {
            foreach (var (file, extension) in checkedFiles)
            {
                var receipt = new ExpenseReceipt(Guid.NewGuid(), extension, CleanFileName(file.FileName, extension));
                await receipts.SaveAsync(expense.Id, receipt, file.Content, ct);
                added.Add(receipt);
            }
            expense.Receipts.AddRange(added);
            await expenses.SaveAsync(expense, ct);
        }
        catch
        {
            foreach (var receipt in added) await receipts.DeleteAsync(expense.Id, receipt);
            expense.Receipts.RemoveAll(added.Contains);
            throw;
        }
    }

    /// <summary>A receipt is a PDF or a JPEG, PNG or WebP photo, checked by its content rather than its name.</summary>
    private string ReceiptExtension(byte[] content)
    {
        if (content.Length >= 5 && content[0] == '%' && content[1] == 'P' && content[2] == 'D' && content[3] == 'F' && content[4] == '-')
        {
            uploads.ValidateAgreementPdf(content);
            return ".pdf";
        }
        return uploads.ValidateServiceImage(content);
    }

    private static string CleanFileName(string? name, string extension)
    {
        var baseName = Path.GetFileNameWithoutExtension(name ?? "");
        var clean = new string(baseName.Where(c => char.IsLetterOrDigit(c) || c is '-' or '_' or ' ').ToArray()).Trim();
        if (clean.Length == 0) clean = "receipt";
        return (clean.Length > 80 ? clean[..80] : clean) + extension;
    }

    private async Task<Expense> LoadAsync(Guid id, Guid version, CancellationToken ct)
    {
        var expense = await expenses.GetAsync(id, ct) ?? throw new ExpenseConflictException(GoneMessage);
        if (expense.Version != version) throw new ExpenseConflictException(ChangedMessage);
        return expense;
    }

    private async Task<Expense> OwnAsync(ExpenseActor actor, Guid id, Guid version, CancellationToken ct)
    {
        var expense = await expenses.GetAsync(id, ct);
        if (expense is null || expense.EmployeeId != actor.EmployeeId) throw new NotFoundException("Expense", id);
        if (expense.Version != version) throw new ExpenseConflictException(ChangedMessage);
        return expense;
    }

    private static void RequireStatus(Expense expense, ExpenseStatus status, string message)
    {
        if (expense.Status != status) throw new ExpenseConflictException($"This expense is {expense.Status.ToString().ToLowerInvariant()}. {message}");
    }

    private void Decide(Expense expense, string adminName, ExpenseStatus status, string? note)
    {
        expense.Status = status;
        expense.DecidedByName = adminName;
        expense.DecidedUtc = Now;
        expense.DecisionNote = note;
        expense.UpdatedUtc = Now;
    }

    private static string? Note(string? text, bool required)
    {
        var note = string.IsNullOrWhiteSpace(text) ? null : text.Trim();
        if (required && note is null) throw new ValidationException("Give a reason.");
        if (note is { Length: > MaxDescriptionLength }) throw new ValidationException($"Keep the reason to {MaxDescriptionLength} characters.");
        return note;
    }

    public static ExpenseDto ToDto(Expense e) => new(e.Id, e.EmployeeId, e.EmployeeName, e.PaidOn, e.AmountGross, e.VatRatePercent, e.VatAmount,
        e.NetAmount, e.Category, e.Description, e.Kind.ToString(), e.PaidBy.ToString(), e.CompanyId, e.BranchId, e.Receipts, e.Status.ToString(),
        e.IsReimbursable, e.CreatedByName, e.DecisionNote, e.DecidedByName, e.DecidedUtc, e.ReimbursedOn, e.History, e.CreatedUtc, e.Version);
}
