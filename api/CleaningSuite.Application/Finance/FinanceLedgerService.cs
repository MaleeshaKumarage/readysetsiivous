using CleaningSuite.Application.Common;
using CleaningSuite.Application.Companies;
using CleaningSuite.Application.Employees;
using CleaningSuite.Application.Expenses;
using CleaningSuite.Application.Invoicing;
using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Partners;
using CleaningSuite.Domain.QualityCycle;
using CleaningSuite.Domain.Shifts;
using FluentValidation;
using static CleaningSuite.Application.Invoicing.ShiftBillingSettingsService;

namespace CleaningSuite.Application.Finance;

/// <summary>One cleaner's part of a visit: scheduled hours (split between the cleaners who did it) × their pay rate.</summary>
/// <summary>
/// One cleaner's pay for one visit: PaidHours × Rate + ExtraNet. Rate is the special pay rate when an agreement sets one, else the
/// profile rate. SpecialPayNet is what the agreement adds over the profile rate; SpecialPay names the agreement ("WorkOrder" or "Visit").
/// </summary>
public record LedgerWorker(Guid EmployeeId, string Name, decimal PaidHours, decimal? Rate, decimal? PayNet, decimal? PayVat,
    decimal ExtraNet = 0, decimal SpecialPayNet = 0, string? SpecialPay = null, string? SpecialPayReason = null, decimal? ProfileRate = null);

/// <summary>
/// One scheduled visit in the month. <see cref="IncomeNet"/> is null when the visit is covered by a monthly fee, which is
/// income of the location rather than of a single visit.
/// </summary>
public record LedgerVisit(Guid ShiftId, string ShiftName, DateTime StartUtc, DateTime EndUtc, decimal ScheduledHours, bool Completed,
    bool InMonthlyFee, decimal? IncomeNet, IReadOnlyList<LedgerWorker> Workers);

/// <summary>An income line exactly as invoicing calculates it for this location and month.</summary>
public record LedgerIncomeLine(Guid ShiftId, string ShiftName, string PricingMode, string Description, decimal NetAmount, int Occurrences);

public record LedgerBranch(Guid BranchId, string Name, decimal IncomeNet, decimal PayNet, decimal PayVat, decimal ProfitNet,
    int CompletedVisits, int OpenVisits, int MissingRates, IReadOnlyList<LedgerIncomeLine> IncomeLines, IReadOnlyList<LedgerVisit> Visits);

public record LedgerCompany(Guid CompanyId, string Name, decimal IncomeNet, decimal PayNet, decimal PayVat, decimal ProfitNet,
    int MissingRates, IReadOnlyList<LedgerBranch> Branches);

public record LedgerPersonLine(Guid CompanyId, string CompanyName, Guid BranchId, string BranchName, Guid ShiftId, string ShiftName,
    DateTime StartUtc, DateTime EndUtc, decimal PaidHours, decimal? Rate, decimal? PayNet, decimal? PayVat,
    decimal ExtraNet = 0, decimal SpecialPayNet = 0, string? SpecialPay = null, string? SpecialPayReason = null);

/// <summary>A completed key pickup or handover by this person, on the job's day. Shown with their work; it carries no hours or pay.</summary>
public record LedgerKeyJob(Guid RequestId, Guid CompanyId, string CompanyName, Guid BranchId, string BranchName, string Kind, DateOnly Date,
    DateTime? StartUtc, DateTime? EndUtc, IReadOnlyList<string> Keys, IReadOnlyList<string> KeysNotMoved);

/// <summary>
/// One person's month. ToPay is pay, pay VAT and <see cref="ReimbursementsGross"/>: the company expenses they paid themselves that
/// were paid out (by payment date) in this month.
/// </summary>
public record LedgerPerson(Guid EmployeeId, string Name, decimal? CurrentRate, int Shifts, decimal Hours, decimal PayNet, decimal PayVat,
    decimal ToPay, int MissingRates, IReadOnlyList<LedgerPersonLine> Lines, decimal SpecialPayNet = 0, decimal ReimbursementsGross = 0,
    IReadOnlyList<LedgerKeyJob>? KeyJobs = null);

/// <summary>An approved company expense paid in the month. Reimbursable ones were paid by the employee and are owed back to them.</summary>
public record LedgerExpense(Guid Id, DateOnly PaidOn, Guid? EmployeeId, string? EmployeeName, string Category, string Description,
    string PaidBy, decimal AmountGross, decimal VatAmount, decimal NetAmount, Guid? CompanyId, Guid? BranchId, bool Reimbursable,
    string Status, DateOnly? ReimbursedOn);

/// <summary>Something that keeps a figure incomplete, such as a missing pay rate or a location without a price.</summary>
public record LedgerWarning(string Kind, string Message, Guid? ShiftId = null, Guid? EmployeeId = null);

/// <summary>
/// ProfitNet is income less pay. Company expenses paid in the month (net of VAT) come off it in ProfitAfterExpensesNet. ToPay includes
/// the month's reimbursements owed to employees.
/// </summary>
public record FinanceLedger(string Month, decimal PayVatRatePercent, decimal IncomeNet, decimal PayNet, decimal PayVat, decimal ToPay,
    decimal ProfitNet, IReadOnlyList<LedgerCompany> Companies, IReadOnlyList<LedgerPerson> People, IReadOnlyList<LedgerWarning> Warnings,
    decimal SpecialPayNet = 0, decimal ExpensesNet = 0, decimal ProfitAfterExpensesNet = 0, decimal ReimbursementsGross = 0,
    IReadOnlyList<LedgerExpense>? Expenses = null);

/// <summary>
/// Monthly income and cleaner pay, location by location. Income is what invoicing bills for the month's completed
/// visits at the agreed prices. Pay is the scheduled hours of each completed visit, split between the cleaners who
/// submitted it, times each cleaner's pay rate in force when they completed it, plus the tenant's pay VAT. Actual
/// worked time never changes pay. Reads only.
/// </summary>
public class FinanceLedgerService(IShiftRepository shifts, IShiftBillingRepository billing, ICompanyRepository companies,
    IBranchRepository branches, IQualityCycleRepository forms, IEmployeeRepository employees, ITenantProfileRepository profiles,
    ITenantContext tenant, IPartnerInvoiceSource? partnerSource = null, ISpecialPayRepository? specialPay = null,
    IExpenseRepository? expenseRepository = null)
{
    public const string WarningMissingRate = "missing-rate";
    public const string WarningMissingPrice = "missing-price";
    public const string WarningUnknownWorker = "unknown-worker";

    private sealed record WorkLine(Guid CompanyId, Guid BranchId, Shift Shift, string ShiftName, DateTime StartUtc, DateTime EndUtc, LedgerWorker Worker);

    public async Task<FinanceLedger> MonthAsync(int year, int month, CancellationToken ct)
    {
        if (year is < 2000 or > 2100 || month is < 1 or > 12)
            throw new ValidationException([new FluentValidation.Results.ValidationFailure("Month", "Choose a month between January 2000 and December 2100.")]);
        var profile = await profiles.GetAsync(tenant.TenantId, ct) ?? throw new NotFoundException("TenantProfile", Guid.Empty);
        var zone = TenantTimeZone.Resolve(profile.TimeZoneId);
        var vatPercent = profile.PayVatRatePercent;
        var first = new DateOnly(year, month, 1); var last = first.AddMonths(1).AddDays(-1);
        var from = TenantTimeZone.StartOfLocalDay(first.ToDateTime(TimeOnly.MinValue), zone);
        var to = TenantTimeZone.StartOfLocalDay(first.AddMonths(1).ToDateTime(TimeOnly.MinValue), zone);
        var people = (await employees.ListAsync(true, ct)).ToDictionary(e => e.Id);
        // Pay agreed with a cleaner for a work order or one visit replaces their profile rate and may add an amount per visit.
        var specials = specialPay is null ? SpecialPayLookup.Empty : new SpecialPayLookup(await specialPay.ListAsync(ct));
        var warnings = new List<LedgerWarning>();
        var partnerByCompany = new Dictionary<Guid, IReadOnlyList<PartnerCleaningRequest>>();
        var companyCache = new Dictionary<Guid, Company?>(); var branchCache = new Dictionary<Guid, Branch?>();
        async Task<Branch?> BranchAsync(Guid id) => branchCache.TryGetValue(id, out var b) ? b : branchCache[id] = await branches.GetAsync(id, ct);
        async Task<Company?> CompanyAsync(Guid id) => companyCache.TryGetValue(id, out var c) ? c : companyCache[id] = await companies.GetAsync(id, ct);

        var branchVisits = new Dictionary<Guid, List<LedgerVisit>>();
        var branchIncome = new Dictionary<Guid, List<LedgerIncomeLine>>();
        var branchCompany = new Dictionary<Guid, Guid>();
        var work = new List<WorkLine>();

        foreach (var shift in (await shifts.ListIncludingInactiveAsync(ct)).OrderBy(s => s.Id))
        {
            if (!partnerByCompany.TryGetValue(shift.CompanyId, out var partnerRequests))
                partnerByCompany[shift.CompanyId] = partnerRequests = partnerSource is null ? [] : await partnerSource.ListCompanyAsync(shift.CompanyId, ct);
            // A partner-created shift counts only while its request is live and accepted, as on invoices.
            if (shift.PartnerRequestId is { } requestId && !partnerRequests.Any(r => r.Id == requestId && r.LinkedShiftId == shift.Id
                && r.Status != "Cancelled" && r.FirstAcceptedAtUtc.HasValue)) continue;
            var schedule = ShiftContractSchedule.Snapshot(shift, zone);
            var resolved = (await QualityCycleOccurrences.ResolvedInWindowAsync(shifts, schedule, from, to, zone, ct, true))
                .Where(v => v.Plan.CompanyId == shift.CompanyId).GroupBy(v => v.Occurrence.StartUtc).Select(g => g.First()).ToArray();
            if (resolved.Length == 0) continue;
            var submitted = (await forms.ListFormsAsync(shift.Id, from, to, ct))
                .Where(f => f.IsSubmitted && !f.ShiftDeletedUtc.HasValue).ToArray();
            // A Deep or SuperDeep visit earns its surcharge here as on its invoice, at the price it froze when it became that type.
            var exceptions = (await shifts.ListOccurrenceExceptionsAsync(shift.Id, new DateTime(2000, 1, 1, 0, 0, 0, DateTimeKind.Utc),
                new DateTime(2200, 1, 1, 0, 0, 0, DateTimeKind.Utc), ct) ?? []).ToArray();
            var cleaningOf = await VisitCleaningLookup.ForShiftAsync(shifts, shift.Id, exceptions, ct);
            var visitKeyOf = VisitKey.Resolver(exceptions);
            var visits = new List<(BillableShiftVisit Billable, QualityCycleForm[] Evidence, Guid BranchId, string ShiftName)>();
            foreach (var v in resolved)
            {
                var evidence = submitted.Where(f => f.ShiftOccurrenceUtc == v.Occurrence.StartUtc
                    && (v.EmployeeIds.Count == 0 || v.EmployeeIds.Contains(f.EmployeeId)))
                    .GroupBy(f => f.EmployeeId).Select(g => RecordedWork.Representative(g)!).ToArray();
                var done = evidence.Select(f => f.EmployeeId).ToHashSet();
                var completed = v.EmployeeIds.Count > 0 ? v.EmployeeIds.All(done.Contains) : done.Count > 0;
                // Only completed visits earn income: an unfinished visit is neither billed hourly nor per visit.
                var (cleaningType, deepSurcharge) = cleaningOf(v.Occurrence.StartUtc);
                visits.Add((new BillableShiftVisit(v.Occurrence.StartUtc, v.Occurrence.EndUtc, v.Plan.BranchId, v.Plan.ShiftName, completed, !completed,
                    cleaningType, deepSurcharge),
                    evidence, v.Plan.BranchId, v.Plan.ShiftName));
            }

            var names = new Dictionary<Guid, string>();
            var valid = true;
            foreach (var branchId in visits.Select(v => v.BranchId).Concat(shift.QualityCyclePlans.Where(p => p.CompanyId == shift.CompanyId).Select(p => p.BranchId)).Append(shift.BranchId).Distinct())
            {
                var branch = await BranchAsync(branchId);
                if (branch is null || branch.CompanyId != shift.CompanyId) { valid = false; continue; }
                names[branchId] = branch.Name;
            }
            if (!valid)
            {
                warnings.Add(new(WarningMissingPrice, $"{shift.Name}: a branch is missing or belongs to another customer, so its income is not counted.", shift.Id));
                visits.RemoveAll(v => !names.ContainsKey(v.BranchId));
            }

            List<CleaningSuite.Domain.Invoicing.InvoiceLine> lines;
            try
            {
                var (pricing, _) = await ShiftPricingResolver.ResolveAsync(shift, partnerRequests, billing, branches, ct);
                // Cancelled visits still count as scheduled for a monthly fee, as on invoices.
                var monthVisits = !pricing.Plans.Any(p => p.Mode == "Monthly") ? visits.Select(v => v.Billable with { Completed = false }).ToArray()
                    : (await QualityCycleOccurrences.ResolvedInWindowAsync(shifts, schedule, from, to, zone, ct, true, includeCancelled: true))
                        .Where(v => v.Plan.CompanyId == shift.CompanyId && names.ContainsKey(v.Plan.BranchId))
                        .GroupBy(v => v.Occurrence.StartUtc).Select(g => g.First())
                        .Select(v => new BillableShiftVisit(v.Occurrence.StartUtc, v.Occurrence.EndUtc, v.Plan.BranchId, v.Plan.ShiftName, false)).ToArray();
                lines = visits.Count == 0 ? [] : ShiftInvoiceCalculator.Calculate(schedule, pricing, visits.Select(v => v.Billable).ToArray(),
                    first, last, zone, names, [], null, null, monthVisits);
            }
            catch (Exception ex) when (ex is ValidationException or ShiftConflictException)
            {
                var message = ex is ValidationException validation ? validation.Errors.FirstOrDefault()?.ErrorMessage ?? ex.Message : ex.Message;
                warnings.Add(new(WarningMissingPrice, $"{shift.Name}: income is not counted. {message}", shift.Id));
                lines = [];
            }

            // Per-visit income from the same lines, so a location's visits add up to its invoice amount.
            var incomeByStart = new Dictionary<DateTime, decimal>();
            var monthlyStarts = new HashSet<DateTime>();
            foreach (var line in lines)
            {
                if (line.PricingMode == "Monthly") { monthlyStarts.UnionWith(line.OccurrenceStartsUtc); continue; }
                var starts = line.OccurrenceStartsUtc;
                if (starts.Count == 0) continue;
                var shares = starts.Select(start => line.PricingMode == "Hourly"
                    ? Round(line.UnitPriceNet * Hours(visits.First(v => v.Billable.StartUtc == start).Billable)) : Round(line.UnitPriceNet)).ToArray();
                shares[^1] += line.NetAmount!.Value - shares.Sum();
                for (var i = 0; i < starts.Count; i++) incomeByStart[starts[i]] = incomeByStart.GetValueOrDefault(starts[i]) + shares[i];
            }
            foreach (var group in lines.Where(l => l.BranchId.HasValue).GroupBy(l => l.BranchId!.Value))
            {
                if (!branchIncome.TryGetValue(group.Key, out var list)) branchIncome[group.Key] = list = [];
                list.AddRange(group.Select(l => new LedgerIncomeLine(shift.Id, l.ShiftName, l.PricingMode, l.Description, l.NetAmount!.Value, l.Occurrences)));
                branchCompany[group.Key] = shift.CompanyId;
            }

            foreach (var visit in visits)
            {
                var hours = Hours(visit.Billable);
                var workers = visit.Evidence.OrderBy(f => f.EmployeeName).ThenBy(f => f.EmployeeId).Select(f =>
                {
                    var paidHours = decimal.Round(hours / visit.Evidence.Length, 2, MidpointRounding.AwayFromZero);
                    people.TryGetValue(f.EmployeeId, out var person);
                    if (person is null) warnings.Add(new(WarningUnknownWorker, $"{f.EmployeeName}: no employee profile, so this work has no pay rate.", shift.Id, f.EmployeeId));
                    var profileRate = person?.PayRateAt(f.EndedAtUtc ?? f.SubmittedUtc ?? visit.Billable.StartUtc);
                    var localDate = DateOnly.FromDateTime(TenantTimeZone.LocalDate(DateTime.SpecifyKind(visit.Billable.StartUtc, DateTimeKind.Utc), zone));
                    var special = specials.For(f.EmployeeId, shift.Id, visitKeyOf(visit.Billable.StartUtc), localDate);
                    var rate = special?.Version.HourlyRateNet ?? profileRate;
                    // The extra goes to this cleaner whole, however many cleaners share the visit's hours.
                    var extra = special?.Version.ExtraPerVisitNet ?? 0;
                    var pay = rate is { } r ? Round(paidHours * r + extra) : (decimal?)null;
                    // What the agreement adds over the profile rate; without a profile rate the agreement sets the whole pay.
                    var added = special is null || pay is null ? 0 : profileRate is { } pr ? pay.Value - Round(paidHours * pr) : pay.Value;
                    return new LedgerWorker(f.EmployeeId, person is null ? f.EmployeeName : Name(person), paidHours, rate, pay,
                        pay is { } p ? Round(p * vatPercent / 100) : null, extra, added, special?.Agreement.Scope, special?.Version.Reason, profileRate);
                }).ToArray();
                var inMonthlyFee = monthlyStarts.Contains(visit.Billable.StartUtc);
                var income = incomeByStart.TryGetValue(visit.Billable.StartUtc, out var amount) ? amount : (decimal?)null;
                if (!branchVisits.TryGetValue(visit.BranchId, out var list)) branchVisits[visit.BranchId] = list = [];
                list.Add(new(shift.Id, visit.ShiftName, visit.Billable.StartUtc, visit.Billable.EndUtc, hours, visit.Billable.Completed,
                    inMonthlyFee, income, workers));
                branchCompany[visit.BranchId] = shift.CompanyId;
                work.AddRange(workers.Select(w => new WorkLine(shift.CompanyId, visit.BranchId, shift, visit.ShiftName, visit.Billable.StartUtc, visit.Billable.EndUtc, w)));
            }
        }

        foreach (var missing in work.Where(w => w.Worker.Rate is null && people.ContainsKey(w.Worker.EmployeeId)).GroupBy(w => w.Worker.EmployeeId))
            warnings.Add(new(WarningMissingRate, $"{missing.First().Worker.Name} has no pay rate for {missing.Count()} {(missing.Count() == 1 ? "shift" : "shifts")}. Set it on their profile.", null, missing.Key));

        var companyList = new List<LedgerCompany>();
        foreach (var companyGroup in branchCompany.GroupBy(kv => kv.Value, kv => kv.Key))
        {
            var company = await CompanyAsync(companyGroup.Key);
            var branchList = new List<LedgerBranch>();
            foreach (var branchId in companyGroup.Distinct())
            {
                var visits = (branchVisits.GetValueOrDefault(branchId) ?? []).OrderBy(v => v.StartUtc).ToArray();
                var incomeLines = branchIncome.GetValueOrDefault(branchId) ?? [];
                var workers = visits.SelectMany(v => v.Workers).ToArray();
                var income = incomeLines.Sum(l => l.NetAmount); var pay = workers.Sum(w => w.PayNet ?? 0);
                branchList.Add(new(branchId, (await BranchAsync(branchId))?.Name ?? "Unknown location", income, pay, workers.Sum(w => w.PayVat ?? 0),
                    income - pay, visits.Count(v => v.Completed), visits.Count(v => !v.Completed), workers.Count(w => w.Rate is null), incomeLines, visits));
            }
            branchList = branchList.OrderBy(b => b.Name, StringComparer.OrdinalIgnoreCase).ToList();
            companyList.Add(new(companyGroup.Key, company?.Name ?? "Unknown customer", branchList.Sum(b => b.IncomeNet), branchList.Sum(b => b.PayNet),
                branchList.Sum(b => b.PayVat), branchList.Sum(b => b.ProfitNet), branchList.Sum(b => b.MissingRates), branchList));
        }
        companyList = companyList.OrderBy(c => c.Name, StringComparer.OrdinalIgnoreCase).ToList();
        var companyNames = companyList.ToDictionary(c => c.CompanyId, c => c.Name);
        var branchNames = companyList.SelectMany(c => c.Branches).ToDictionary(b => b.BranchId, b => b.Name);

        var personList = work.GroupBy(w => w.Worker.EmployeeId).Select(g =>
        {
            people.TryGetValue(g.Key, out var person);
            var lines = g.OrderBy(w => w.StartUtc).Select(w => new LedgerPersonLine(w.CompanyId, companyNames.GetValueOrDefault(w.CompanyId, ""),
                w.BranchId, branchNames.GetValueOrDefault(w.BranchId, ""), w.Shift.Id, w.ShiftName, w.StartUtc, w.EndUtc,
                w.Worker.PaidHours, w.Worker.Rate, w.Worker.PayNet, w.Worker.PayVat,
                w.Worker.ExtraNet, w.Worker.SpecialPayNet, w.Worker.SpecialPay, w.Worker.SpecialPayReason)).ToArray();
            var pay = lines.Sum(l => l.PayNet ?? 0); var vat = lines.Sum(l => l.PayVat ?? 0);
            return new LedgerPerson(g.Key, g.First().Worker.Name, person?.PayRate, lines.Length, lines.Sum(l => l.PaidHours), pay, vat, pay + vat,
                lines.Count(l => l.Rate is null), lines, lines.Sum(l => l.SpecialPayNet));
        }).OrderBy(p => p.Name, StringComparer.OrdinalIgnoreCase).ToArray();

        // Expenses count in the month the payment was made, whenever they were entered or approved. Personal ones are records only.
        var monthExpenses = expenseRepository is null ? []
            : (await expenseRepository.ListAsync(new ExpenseQuery(PaidFrom: first, PaidTo: last, Take: 10_000), ct))
                .Where(e => e.IsApproved && e.Kind == CleaningSuite.Domain.Expenses.ExpenseKind.Company)
                .OrderBy(e => e.PaidOn).ThenBy(e => e.CreatedUtc).ThenBy(e => e.Id)
                .Select(e => new LedgerExpense(e.Id, e.PaidOn, e.EmployeeId, e.EmployeeName, e.Category, e.Description, e.PaidBy.ToString(),
                    e.AmountGross, e.VatAmount, e.NetAmount, e.CompanyId, e.BranchId, e.IsReimbursable, e.Status.ToString(), e.ReimbursedOn))
                .ToArray();
        var owed = monthExpenses.Where(e => e.Reimbursable).GroupBy(e => e.EmployeeId!.Value).ToDictionary(g => g.Key, g => (g.Sum(e => e.AmountGross), g.First().EmployeeName));
        personList = personList.Select(p => owed.TryGetValue(p.EmployeeId, out var o) ? p with { ReimbursementsGross = o.Item1, ToPay = p.ToPay + o.Item1 } : p)
            .Concat(owed.Where(o => personList.All(p => p.EmployeeId != o.Key)).Select(o =>
            {
                people.TryGetValue(o.Key, out var person);
                return new LedgerPerson(o.Key, person is null ? o.Value.Item2 ?? "Unknown employee" : Name(person), person?.PayRate, 0, 0, 0, 0,
                    o.Value.Item1, 0, [], 0, o.Value.Item1);
            }))
            .OrderBy(p => p.Name, StringComparer.OrdinalIgnoreCase).ToArray();

        personList = await WithKeyJobsAsync(personList);

        var totalIncome = companyList.Sum(c => c.IncomeNet); var totalPay = companyList.Sum(c => c.PayNet); var totalVat = companyList.Sum(c => c.PayVat);
        var expensesNet = monthExpenses.Sum(e => e.NetAmount); var reimbursements = monthExpenses.Where(e => e.Reimbursable).Sum(e => e.AmountGross);
        return new($"{year:D4}-{month:D2}", vatPercent, totalIncome, totalPay, totalVat, totalPay + totalVat + reimbursements, totalIncome - totalPay,
            companyList, personList, warnings, personList.Sum(p => p.SpecialPayNet), expensesNet, totalIncome - totalPay - expensesNet, reimbursements,
            monthExpenses);

        // Key pickups and handovers sit beside the paid work and change no total. Someone who only handled keys is listed too.
        async Task<LedgerPerson[]> WithKeyJobsAsync(LedgerPerson[] list)
        {
            var jobs = partnerSource is null ? [] : await partnerSource.ListKeyJobsAsync(first, last, ct) ?? [];
            var byPerson = new Dictionary<Guid, List<LedgerKeyJob>>();
            foreach (var job in jobs.Where(j => j.AssignedEmployeeId.HasValue).OrderBy(j => j.Date).ThenBy(j => j.StartUtc).ThenBy(j => j.Id))
            {
                if (!byPerson.TryGetValue(job.AssignedEmployeeId!.Value, out var own)) byPerson[job.AssignedEmployeeId.Value] = own = [];
                own.Add(new(job.Id, job.CompanyId, (await CompanyAsync(job.CompanyId))?.Name ?? "Unknown customer", job.BranchId, (await BranchAsync(job.BranchId))?.Name ?? "Unknown location",
                    job.Kind, job.Date, job.StartUtc, job.EndUtc, job.Keys.Where(k => k.ChangedHands).Select(k => k.Number).ToArray(), job.Keys.Where(k => !k.ChangedHands).Select(k => k.Number).ToArray()));
            }
            return list.Select(p => p with { KeyJobs = byPerson.GetValueOrDefault(p.EmployeeId) ?? [] })
                .Concat(byPerson.Where(x => list.All(p => p.EmployeeId != x.Key)).Select(x => new LedgerPerson(x.Key, people.TryGetValue(x.Key, out var person) ? Name(person) : "Unknown employee",
                    person?.PayRate, 0, 0, 0, 0, 0, 0, [], KeyJobs: x.Value)))
                .OrderBy(p => p.Name, StringComparer.OrdinalIgnoreCase).ToArray();
        }
    }

    private static decimal Hours(BillableShiftVisit visit) => (decimal)(visit.EndUtc - visit.StartUtc).Ticks / TimeSpan.TicksPerHour;
    private static string Name(Employee e) => $"{e.FirstName} {e.LastName}".Trim() is { Length: > 0 } name ? name : e.Email;
}
