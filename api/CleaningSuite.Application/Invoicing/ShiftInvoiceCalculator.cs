using CleaningSuite.Application.Shifts;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Invoicing;
using CleaningSuite.Domain.QualityCycle;
using CleaningSuite.Domain.Shifts;
using static CleaningSuite.Application.Invoicing.ShiftBillingSettingsService;

namespace CleaningSuite.Application.Invoicing;

public record MonthlyInvoiceOverride(Guid ShiftId, string Month, decimal AmountNet, string Reason);
public record BillableShiftVisit(DateTime StartUtc, DateTime EndUtc, Guid BranchId, string ShiftName, bool Completed, bool Unstarted = false,
    string CleaningType = CleaningTypes.Normal, decimal? DeepSurchargeNet = null);

/// <summary>Pure decimal calculation; consumes schedule/completion facts, never changes work evidence.</summary>
public static class ShiftInvoiceCalculator
{
    public static List<InvoiceLine> Calculate(Shift shift, ShiftBillingProfile profile, IReadOnlyList<BillableShiftVisit> visits,
        DateOnly from, DateOnly to, TimeZoneInfo zone, IReadOnlyDictionary<Guid, string> branches,
        IReadOnlyList<MonthlyInvoiceOverride> overrides,
        // Completion-month billing passes each billed visit's completion time: every visit becomes its own line.
        IReadOnlyDictionary<DateTime, DateTime>? completedAtByStart = null,
        // The period that monthly prices are charged over; defaults to the visit range.
        (DateOnly From, DateOnly To)? billingPeriod = null,
        // Every scheduled visit in the calendar months being billed, including visits outside [from, to].
        // A monthly fee is divided by these, so partial invoices for one month add up to the full-month fee.
        IReadOnlyList<BillableShiftVisit>? monthVisits = null)
    {
        if (profile.Plans.GroupBy(p => p.EffectiveFrom).Any(g => g.Count() > 1)) Invalid("Pricing has duplicate effective dates. Correct the pricing history before invoicing.");
        foreach (var plan in profile.Plans)
        {
            Rate(plan.RateNet, plan.VatRatePercent);
            if (plan.Mode is not ("Monthly" or "Hourly" or "PerOccurrence")) Invalid("The work order has an unsupported pricing mode. Correct pricing before invoicing.");
        }
        ShiftPricingPlan? Price(DateOnly date) => profile.Plans.Where(p => p.EffectiveFrom <= date).OrderByDescending(p => p.EffectiveFrom).FirstOrDefault();
        var history = shift.QualityCyclePlans.OrderBy(p => p.EffectiveFromUtc).ToArray();
        QualityCyclePlan? Active(DateOnly date)
        {
            var end = TenantTimeZone.StartOfLocalDay(date.AddDays(1).ToDateTime(TimeOnly.MinValue), zone);
            var plan = history.LastOrDefault(p => p.EffectiveFromUtc < end)
                ?? (history.Length == 0 ? new QualityCyclePlan { CompanyId = shift.CompanyId, BranchId = shift.BranchId,
                    ShiftName = shift.Name, IsActive = shift.IsActive, ValidFrom = shift.ValidFrom ?? TenantTimeZone.LocalDate(shift.CreatedUtc, zone), ValidUntil = shift.ValidUntil } : null);
            return plan is not null && plan.IsActive && plan.CompanyId == shift.CompanyId
                && (!plan.ValidFrom.HasValue || date >= DateOnly.FromDateTime(plan.ValidFrom.Value))
                && (!plan.ValidUntil.HasValue || date <= DateOnly.FromDateTime(plan.ValidUntil.Value)) ? plan : null;
        }
        string Branch(Guid id) => branches.TryGetValue(id, out var name) ? name : throw new ShiftConflictException("A work order branch is missing. Restore its customer/branch association before invoicing.");
        // A booking whose price was frozen when it was requested carries its own price and VAT. It is billed per visit at
        // that price whatever the property charges on its date, and it never counts toward a monthly fee.
        bool Frozen(DateTime startUtc) => profile.Overrides.Any(o => o.OccurrenceStartUtc == startUtc && o.VatRatePercent is not null);
        ShiftPricingPlan VisitPlan(BillableShiftVisit visit, DateOnly date)
        {
            if (Frozen(visit.StartUtc))
            {
                var frozen = profile.Overrides.First(o => o.OccurrenceStartUtc == visit.StartUtc);
                return new("PerOccurrence", frozen.RateNet, frozen.VatRatePercent!.Value, date);
            }
            return Price(date)!;
        }
        var monthlyDays = new List<(DateOnly Date, ShiftPricingPlan Price, QualityCyclePlan Plan)>();
        var billFrom = billingPeriod?.From ?? from; var billTo = billingPeriod?.To ?? to;
        for (var day = billFrom; day <= billTo; day = day.AddDays(1))
        {
            var active = Active(day); if (active is null) continue;
            var price = Price(day);
            if (price is null) Invalid($"{shift.Name}: no price is configured for {day:yyyy-MM-dd}. Add an effective price before invoicing.");
            if (price!.Mode == "Monthly") monthlyDays.Add((day, price, active));
        }
        var lines = new List<InvoiceLine>();
        foreach (var group in monthlyDays.GroupBy(d => (Month: d.Date.ToString("yyyy-MM"), d.Price, d.Plan.BranchId, d.Plan.ShiftName)))
        {
            var days = group.Select(d => d.Date).ToHashSet(); var first = days.Min(); var last = days.Max();
            var visitsInLine = visits.Where(v => !Frozen(v.StartUtc) && v.BranchId == group.Key.BranchId && days.Contains(DateOnly.FromDateTime(TenantTimeZone.LocalDate(v.StartUtc, zone)))).ToArray();
            // The monthly fee is earned by completed visits: fee x completed / scheduled visits in the calendar month.
            // Each invoice bills the completed visits it covers, so partial invoices for one month add up to the full fee.
            // A shift that ends mid-month has fewer scheduled visits, so it is billed only for what it covered.
            // Only visits on this price segment's active days count, so a mid-month price change keeps its own denominator.
            var monthKey = group.Key.Month;
            var scheduledInMonth = (monthVisits ?? visits).Count(v =>
            {
                if (Frozen(v.StartUtc)) return false;
                var date = DateOnly.FromDateTime(TenantTimeZone.LocalDate(v.StartUtc, zone));
                return v.BranchId == group.Key.BranchId && date.ToString("yyyy-MM") == monthKey
                    && Price(date) is { } price && price.EffectiveFrom == group.Key.Price.EffectiveFrom
                    && Active(date) is { } plan && plan.BranchId == group.Key.BranchId;
            });
            var completedInLine = visitsInLine.Where(v => v.Completed).ToArray();
            var completedInMonth = completedInLine.Length;
            // A month with no scheduled visits has nothing to bill: no "0/0" line, unless a monthly override names it.
            if (scheduledInMonth == 0 && !overrides.Any(o => o.ShiftId == shift.Id && o.Month == monthKey)) continue;
            var fraction = scheduledInMonth == 0 ? 0m : (decimal)completedInMonth / scheduledInMonth;
            lines.Add(new() { ShiftId = shift.Id, ShiftName = group.Key.ShiftName, BranchName = Branch(group.Key.BranchId), BranchId = group.Key.BranchId,
                PricingMode = "Monthly", Month = group.Key.Month, PeriodFrom = first, PeriodTo = last,
                LineKey = $"{shift.Id:N}:{group.Key.Month}:{group.Key.Price.EffectiveFrom:yyyyMMdd}:{group.Key.BranchId:N}",
                Description = $"{group.Key.Price.RateNet:0.00} EUR × {completedInMonth}/{scheduledInMonth} completed visits",
                Quantity = fraction, UnitPriceNet = group.Key.Price.RateNet,
                NetAmount = Round(group.Key.Price.RateNet * fraction), VatRatePercent = group.Key.Price.VatRatePercent,
                // Hours and occurrences describe only the completed visits this line bills, matching the quantity.
                Hours = completedInLine.Sum(v => (decimal)(v.EndUtc - v.StartUtc).Ticks / TimeSpan.TicksPerHour), Occurrences = completedInLine.Length,
                OccurrenceStartsUtc = completedInLine.Select(v => v.StartUtc).Order().ToList() });
        }
        var pricedVisits = visits.Select(v => (Visit: v, Date: DateOnly.FromDateTime(TenantTimeZone.LocalDate(v.StartUtc, zone))))
            .Where(v => v.Date >= from && v.Date <= to).Select(v => (v.Visit, v.Date, Price: VisitPlan(v.Visit, DateOnly.FromDateTime(TenantTimeZone.LocalDate(v.Visit.StartUtc, zone))))).ToArray();
        if (pricedVisits.Any(v => v.Price is null)) Invalid($"{shift.Name}: a scheduled visit has no effective price. Add pricing before invoicing.");
        // Unstarted visits are billed only when the user ticked them in (Completed); unticked ones bill nothing.
        foreach (var group in pricedVisits.Where(v => v.Price!.Mode != "Monthly" && (v.Price.Mode != "PerOccurrence" ? (v.Visit.Completed || !v.Visit.Unstarted) : v.Visit.Completed))
            .Select(v => { var special = v.Price!.Mode == "PerOccurrence" ? profile.Overrides.FirstOrDefault(o => o.OccurrenceStartUtc == v.Visit.StartUtc) : null;
                return (v.Visit, v.Date, Price: v.Price!, Rate: special?.RateNet ?? v.Price!.RateNet, Reason: special?.Reason,
                    Vat: special?.VatRatePercent ?? v.Price!.VatRatePercent); })
            .GroupBy(v => (v.Price, v.Rate, v.Reason, v.Vat, v.Visit.BranchId, v.Visit.ShiftName,
                // Per-occurrence billing keeps each completed visit on its own line, with its own completion time.
                Start: completedAtByStart is null ? (DateTime?)null : v.Visit.StartUtc)))
        {
            var hours = group.Sum(v => (decimal)(v.Visit.EndUtc - v.Visit.StartUtc).Ticks / TimeSpan.TicksPerHour);
            var quantity = group.Key.Price.Mode == "Hourly" ? hours : group.Count();
            var line = new InvoiceLine { ShiftId = shift.Id, ShiftName = group.Key.ShiftName, BranchName = Branch(group.Key.BranchId), BranchId = group.Key.BranchId,
                PricingMode = group.Key.Price.Mode, PeriodFrom = group.Min(v => v.Date), PeriodTo = group.Max(v => v.Date),
                // The key names the group, not its position, so a discount stays on its line when other lines come or go.
                LineKey = $"{shift.Id:N}:{group.Key.Price.EffectiveFrom:yyyyMMdd}:{group.Key.BranchId:N}:{GroupKey(group.Key.Price.Mode, group.Key.Rate, group.Key.Vat, group.Key.Reason, group.Key.ShiftName, group.Key.Start)}",
                Quantity = quantity, UnitPriceNet = group.Key.Rate, NetAmount = Round(quantity * group.Key.Rate),
                VatRatePercent = group.Key.Vat, Hours = hours, Occurrences = group.Count(), OverrideReason = group.Key.Reason,
                OccurrenceStartsUtc = group.Select(v => v.Visit.StartUtc).Order().ToList() };
            if (group.Key.Start is { } start && completedAtByStart!.TryGetValue(start, out var completedAt))
            {
                line.CompletedAtUtc = completedAt;
                line.CompletedOn = DateOnly.FromDateTime(TenantTimeZone.LocalDate(completedAt, zone));
            }
            lines.Add(line);
        }
        foreach (var adjustment in overrides.Where(o => o.ShiftId == shift.Id))
        {
            var affected = lines.Where(l => l.Month == adjustment.Month && l.PricingMode == "Monthly").ToArray();
            if (affected.Length == 0) Invalid($"{shift.Name}: monthly override {adjustment.Month} has no monthly-priced active days in the selected range.");
            if (affected.Select(l => l.VatRatePercent).Distinct().Count() != 1) Invalid("A monthly override cannot combine different VAT rates. Invoice the price periods separately.");
            var first = affected[0];
            lines.RemoveAll(l => affected.Contains(l));
            lines.Add(new() { ShiftId = shift.Id, ShiftName = first.ShiftName, BranchName = string.Join(" / ", affected.Select(l => l.BranchName).Distinct()),
                PricingMode = "Monthly", Month = adjustment.Month, PeriodFrom = affected.Min(l => l.PeriodFrom), PeriodTo = affected.Max(l => l.PeriodTo),
                LineKey = $"{shift.Id:N}:{adjustment.Month}:override", Description = string.Join(" + ", affected.Select(l => l.Description)),
                Quantity = 1, UnitPriceNet = adjustment.AmountNet, NetAmount = adjustment.AmountNet, VatRatePercent = first.VatRatePercent,
                Hours = affected.Sum(l => l.Hours), Occurrences = affected.Sum(l => l.Occurrences), OverrideReason = adjustment.Reason.Trim(),
                OccurrenceStartsUtc = affected.SelectMany(l => l.OccurrenceStartsUtc).Order().ToList() });
        }
        // Deep and super deep cleaning are a surcharge per completed visit of that type, on its own line, so the visit's agreed
        // price stays unchanged. Each visit bills the company price it froze when it became that type, so visits with
        // different prices get their own lines.
        foreach (var (type, mode, key, label) in new[]
        {
            (CleaningTypes.Deep, "DeepCleaning", "deep", "Deep cleaning surcharge"),
            (CleaningTypes.SuperDeep, "SuperDeepCleaning", "superdeep", "Super deep cleaning surcharge"),
        })
        foreach (var group in pricedVisits.Where(v => v.Visit.Completed && v.Visit.CleaningType == type)
            .GroupBy(v => (v.Price!.VatRatePercent, v.Visit.BranchId, Surcharge: DeepCleaningPrice.Billed(type, v.Visit.DeepSurchargeNet) ?? 0m)))
        {
            var count = group.Count();
            var surcharge = group.Key.Surcharge;
            lines.Add(new InvoiceLine { ShiftId = shift.Id, ShiftName = group.First().Visit.ShiftName, BranchName = Branch(group.Key.BranchId), BranchId = group.Key.BranchId,
                PricingMode = mode, PeriodFrom = group.Min(v => v.Date), PeriodTo = group.Max(v => v.Date),
                LineKey = $"{shift.Id:N}:{key}:{group.Key.BranchId:N}:{group.Key.VatRatePercent:0.###}:{surcharge:0.00}",
                Description = string.Create(System.Globalization.CultureInfo.InvariantCulture, $"{label} {surcharge:0.00} EUR × {count}"),
                Quantity = count, UnitPriceNet = surcharge, NetAmount = Round(surcharge * count),
                VatRatePercent = group.Key.VatRatePercent, Occurrences = count,
                OccurrenceStartsUtc = group.Select(v => v.Visit.StartUtc).Order().ToList() });
        }
        foreach (var line in lines) line.VatAmount = Round(line.NetAmount!.Value * line.VatRatePercent / 100);
        return lines.OrderBy(l => l.PeriodFrom).ThenBy(l => l.BranchName).ToList();
    }

    private static string GroupKey(string mode, decimal rate, decimal vat, string? reason, string shiftName, DateTime? start) =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(string.Create(System.Globalization.CultureInfo.InvariantCulture,
            $"{mode}|{rate:0.######}|{vat:0.###}|{reason}|{shiftName}|{start:O}"))))[..12].ToLowerInvariant();
}
