using System.Linq;
using CleaningSuite.Application.Invoicing;
using CleaningSuite.Domain.Invoicing;
using CleaningSuite.Domain.Shifts;
using FluentValidation;
namespace CleaningSuite.Tests.Invoicing;
public class ShiftInvoiceCalculatorTests
{
    private static readonly Guid BranchId = Guid.NewGuid();
    private static readonly IReadOnlyDictionary<Guid,string> Branches = new Dictionary<Guid,string> { [BranchId] = "AAA1" };
    private static Shift Shift() => new() { Id = Guid.NewGuid(), Name = "Biweekly", BranchId = BranchId, CompanyId = Guid.NewGuid(), IsActive = true, ValidFrom = new DateTime(2024,1,1) };
    private static ShiftBillingProfile Price(string mode, decimal rate, DateOnly from) => new() { Plans = [new(mode,rate,25.5m,from)] };
    private static List<InvoiceLine> Calculate(Shift s, ShiftBillingProfile p, DateOnly from, DateOnly to, IReadOnlyList<BillableShiftVisit>? visits = null, IReadOnlyList<MonthlyInvoiceOverride>? overrides = null) => ShiftInvoiceCalculator.Calculate(s,p,visits ?? [],from,to,TimeZoneInfo.Utc,Branches,overrides ?? []);
    // Monthly fee = monthly rate x completed visits / scheduled visits in the month (the shift's active days only).
    private static BillableShiftVisit MonthlyVisit(DateTime day, bool completed) => new(day.AddHours(8), day.AddHours(10), BranchId, "Biweekly", completed);
    [Theory]
    [InlineData(4,2,75)]
    [InlineData(5,3,90)]
    [InlineData(5,2,60)]
    [InlineData(4,4,150)]
    [InlineData(4,0,0)]
    public void Monthly_fee_follows_completed_visits_over_scheduled_visits(int scheduled,int completed,decimal expected)
    {
        var visits=Enumerable.Range(0,scheduled).Select(i=>MonthlyVisit(new DateTime(2026,10,1+i*7),i<completed)).ToList();
        var line=Assert.Single(Calculate(Shift(),Price("Monthly",150,new(2026,10,1)),new(2026,10,1),new(2026,10,31),visits));
        Assert.Equal(expected,line.NetAmount);
        Assert.Equal((decimal)completed/scheduled,line.Quantity);
        Assert.Equal(Math.Round(expected*.255m,2,MidpointRounding.AwayFromZero),line.VatAmount);
    }

    [Fact]
    public void Monthly_line_reports_hours_and_visits_only_for_the_completed_visits_it_bills()
    {
        // Four scheduled visits of two hours each, two completed: the line bills and reports two visits, four hours.
        var visits=Enumerable.Range(0,4).Select(i=>MonthlyVisit(new DateTime(2026,10,1+i*7),i<2)).ToList();
        var line=Assert.Single(Calculate(Shift(),Price("Monthly",150,new(2026,10,1)),new(2026,10,1),new(2026,10,31),visits));
        Assert.Equal(2,line.Occurrences);
        Assert.Equal(4m,line.Hours);
    }
    [Fact]
    public void Shift_ending_mid_month_is_billed_only_for_the_visits_it_covered()
    {
        // The shift ends on 22 Oct, so the 29 Oct visit is outside its active days and does not count.
        var shift=Shift();shift.ValidUntil=new(2026,10,22);
        var visits=new[]{MonthlyVisit(new DateTime(2026,10,1),true),MonthlyVisit(new DateTime(2026,10,8),true),MonthlyVisit(new DateTime(2026,10,15),false),MonthlyVisit(new DateTime(2026,10,22),false),MonthlyVisit(new DateTime(2026,10,29),true)};
        var line=Assert.Single(Calculate(shift,Price("Monthly",150,new(2026,10,1)),new(2026,10,1),new(2026,10,31),visits));
        Assert.Equal(75m,line.NetAmount);
        // Only the two completed visits on active days are billed and counted.
        Assert.Equal(2,line.Occurrences);
    }
    [Fact]
    public void Partial_selection_bills_the_completed_share_of_the_visits_it_covers()
    {
        var shift=Shift();shift.ValidFrom=new(2026,10,2);
        var visits=new[]{MonthlyVisit(new DateTime(2026,10,2),true),MonthlyVisit(new DateTime(2026,10,9),true),MonthlyVisit(new DateTime(2026,10,16),true),MonthlyVisit(new DateTime(2026,10,23),false),MonthlyVisit(new DateTime(2026,10,30),false)};
        var line=Assert.Single(Calculate(shift,Price("Monthly",150,new(2026,10,1)),new(2026,10,2),new(2026,10,31),visits));
        Assert.Equal(90m,line.NetAmount);
    }
    [Fact]
    public void Partial_invoices_for_one_month_add_up_to_the_full_month_fee()
    {
        // 4 visits in October, 2 completed (both in the first half). A full-month invoice bills 2/4 of 150 = 75.
        var all=new[]{MonthlyVisit(new DateTime(2026,10,1),true),MonthlyVisit(new DateTime(2026,10,8),true),MonthlyVisit(new DateTime(2026,10,15),false),MonthlyVisit(new DateTime(2026,10,22),false)};
        var shift=Shift();var price=Price("Monthly",150,new(2026,10,1));
        var full=Assert.Single(ShiftInvoiceCalculator.Calculate(shift,price,all,new(2026,10,1),new(2026,10,31),TimeZoneInfo.Utc,Branches,[],null,null,all));
        Assert.Equal(75m,full.NetAmount);
        // Split into two invoices. Each invoice gets the visits in its window, but the fee is divided by all October visits.
        var firstHalf=all.Where(v=>v.StartUtc.Day<=15).ToArray();
        var secondHalf=all.Where(v=>v.StartUtc.Day>15).ToArray();
        var a=Assert.Single(ShiftInvoiceCalculator.Calculate(shift,price,firstHalf,new(2026,10,1),new(2026,10,15),TimeZoneInfo.Utc,Branches,[],null,null,all));
        var b=Assert.Single(ShiftInvoiceCalculator.Calculate(shift,price,secondHalf,new(2026,10,16),new(2026,10,31),TimeZoneInfo.Utc,Branches,[],null,null,all));
        Assert.Equal(75m,a.NetAmount);
        Assert.Equal(0m,b.NetAmount);
        Assert.Equal(full.NetAmount,a.NetAmount+b.NetAmount);
    }
    [Fact]
    public void Full_month_with_no_active_days_does_not_charge()
    {
        var shift=Shift();shift.ValidFrom=new(2026,11,1);
        Assert.Empty(Calculate(shift,Price("Monthly",150,new(2026,10,1)),new(2026,10,1),new(2026,10,31)));
    }
    [Fact]
    public void A_monthly_priced_month_with_no_scheduled_visits_adds_no_zero_line()
    {
        // A property's main shift has only one-off visits; with none in the month there is no "0/0 completed visits" line.
        Assert.Empty(Calculate(Shift(),Price("Monthly",800,new(2026,12,1)),new(2026,12,1),new(2026,12,31)));
    }
    [Fact]
    public void Hourly_visit_that_never_started_bills_no_hours_while_the_completed_visit_bills_its_hours()
    {
        // Two scheduled 2-hour visits at 40 EUR/h: one completed, one never started (no recorded start).
        var completed=new BillableShiftVisit(new DateTime(2026,10,5,8,0,0),new DateTime(2026,10,5,10,0,0),BranchId,"Biweekly",true);
        var neverStarted=new BillableShiftVisit(new DateTime(2026,10,12,8,0,0),new DateTime(2026,10,12,10,0,0),BranchId,"Biweekly",false,Unstarted:true);
        var line=Assert.Single(Calculate(Shift(),Price("Hourly",40,new(2026,10,1)),new(2026,10,1),new(2026,10,31),new[]{completed,neverStarted}));
        Assert.Equal(2m,line.Quantity);
        Assert.Equal(80m,line.NetAmount);
        Assert.Equal(1,line.Occurrences);
    }

    [Fact]
    public void Monthly_override_replaces_proration_and_keeps_explanation()
    {
        var s=Shift(); var lines=Calculate(s,Price("Monthly",150,new(2026,10,1)),new(2026,10,17),new(2026,10,31),overrides:[new(s.Id,"2026-10",100,"Agreed amount")]);
        var line=Assert.Single(lines);Assert.Equal(100,line.NetAmount);Assert.Equal("Agreed amount",line.OverrideReason);Assert.Equal(25.5m,line.VatAmount);
    }
    [Fact]
    public void Midmonth_price_change_uses_each_effective_price()
    {
        var s=Shift();var profile=Price("Monthly",310,new(2026,10,1));profile.Plans.Add(new("Monthly",620,25.5m,new(2026,10,17)));
        var visits=new[]{MonthlyVisit(new DateTime(2026,10,1),true),MonthlyVisit(new DateTime(2026,10,8),false),MonthlyVisit(new DateTime(2026,10,22),true),MonthlyVisit(new DateTime(2026,10,29),true)};
        var lines=Calculate(s,profile,new(2026,10,1),new(2026,10,31),visits);
        // Before 17 Oct: 310 x 1/2 = 155. From 17 Oct: 620 x 2/2 = 620.
        Assert.Equal(2,lines.Count);Assert.Equal(775,lines.Sum(l=>l.NetAmount));Assert.Contains(lines,l=>l.NetAmount==155);Assert.Contains(lines,l=>l.NetAmount==620);
    }
    [Fact]
    public void Monthly_override_cannot_hide_mixed_vat_rates()
    {
        var s=Shift();var profile=Price("Monthly",310,new(2026,10,1));profile.Plans.Add(new("Monthly",310,10,new(2026,10,17)));
        Assert.Throws<ValidationException>(()=>Calculate(s,profile,new(2026,10,1),new(2026,10,31),overrides:[new(s.Id,"2026-10",200,"Agreed") ]));
    }
    [Fact]
    public void Hourly_rate_uses_scheduled_hours_even_for_uncompleted_visits()
    {
        var s=Shift();var start=new DateTime(2026,10,2,8,0,0,DateTimeKind.Utc);
        var line=Assert.Single(Calculate(s,Price("Hourly",20,new(2026,10,1)),new(2026,10,1),new(2026,10,31),[new(start,start.AddHours(3),BranchId,s.Name,false)]));
        Assert.Equal(3,line.Hours);Assert.Equal(3,line.Quantity);Assert.Equal(60,line.NetAmount);Assert.Equal(1,line.Occurrences);
    }
    [Fact]
    public void Per_visit_bills_only_completed_occurrences_and_applies_individual_override()
    {
        var s=Shift();var start=new DateTime(2026,10,2,8,0,0,DateTimeKind.Utc);var p=Price("PerOccurrence",30,new(2026,10,1));p.Overrides.Add(new(start,45,"Extra work"));
        var lines=Calculate(s,p,new(2026,10,1),new(2026,10,31),[new(start,start.AddHours(2),BranchId,s.Name,true),new(start.AddDays(1),start.AddDays(1).AddHours(2),BranchId,s.Name,true),new(start.AddDays(2),start.AddDays(2).AddHours(2),BranchId,s.Name,false)]);
        Assert.Equal(75,lines.Sum(l=>l.NetAmount));Assert.Equal(2,lines.Sum(l=>l.Occurrences));Assert.Contains(lines,l=>l.OverrideReason=="Extra work"&&l.NetAmount==45);
    }

    [Fact]
    public void A_completed_Deep_visit_adds_a_15_euro_surcharge_line_and_leaves_its_visit_price_unchanged()
    {
        var s=Shift();var deep=new DateTime(2026,10,2,8,0,0,DateTimeKind.Utc);var normal=deep.AddDays(1);
        var lines=Calculate(s,Price("PerOccurrence",30,new(2026,10,1)),new(2026,10,1),new(2026,10,31),
            [new(deep,deep.AddHours(2),BranchId,s.Name,true,false,"Deep"),new(normal,normal.AddHours(2),BranchId,s.Name,true,false,"Normal")]);
        var surcharge=Assert.Single(lines,l=>l.PricingMode=="DeepCleaning");
        Assert.Equal(15,surcharge.NetAmount);Assert.Equal(1,surcharge.Quantity);Assert.Equal(15,surcharge.UnitPriceNet);Assert.Equal(25.5m,surcharge.VatRatePercent);
        // The visit price lines are untouched: two normal per-visit lines at 30 each, the Deep one included.
        Assert.Equal(60,lines.Where(l=>l.PricingMode=="PerOccurrence").Sum(l=>l.NetAmount));
    }

    [Fact]
    public void A_Deep_visit_that_is_not_completed_adds_no_surcharge()
    {
        var s=Shift();var start=new DateTime(2026,10,2,8,0,0,DateTimeKind.Utc);
        var lines=Calculate(s,Price("PerOccurrence",30,new(2026,10,1)),new(2026,10,1),new(2026,10,31),
            [new(start,start.AddHours(2),BranchId,s.Name,false,false,"Deep")]);
        Assert.DoesNotContain(lines,l=>l.PricingMode=="DeepCleaning");
    }

    [Fact]
    public void A_monthly_fee_property_keeps_its_fee_and_gets_one_surcharge_line_for_its_completed_Deep_visits()
    {
        var s=Shift();var first=new DateTime(2026,10,6,8,0,0,DateTimeKind.Utc);var second=first.AddDays(7);var third=first.AddDays(14);
        var lines=Calculate(s,Price("Monthly",100,new(2026,10,1)),new(2026,10,1),new(2026,10,31),
            [new(first,first.AddHours(2),BranchId,s.Name,true,false,"Deep"),new(second,second.AddHours(2),BranchId,s.Name,true,false,"Deep"),
             new(third,third.AddHours(2),BranchId,s.Name,true,false,"Normal")]);
        Assert.Contains(lines,l=>l.PricingMode=="Monthly"&&l.NetAmount>0);
        var surcharge=Assert.Single(lines,l=>l.PricingMode=="DeepCleaning");
        Assert.Equal(2,surcharge.Quantity);Assert.Equal(30,surcharge.NetAmount);
    }

    [Fact]
    public void A_Deep_visit_on_an_hourly_property_adds_15_euro_once_however_many_hours_it_lasts()
    {
        var s=Shift();var start=new DateTime(2026,10,2,8,0,0,DateTimeKind.Utc);
        var lines=Calculate(s,Price("Hourly",20,new(2026,10,1)),new(2026,10,1),new(2026,10,31),
            [new(start,start.AddHours(3),BranchId,s.Name,true,false,"Deep")]);
        Assert.Equal(60,lines.Where(l=>l.PricingMode=="Hourly").Sum(l=>l.NetAmount));
        var surcharge=Assert.Single(lines,l=>l.PricingMode=="DeepCleaning");
        Assert.Equal(1,surcharge.Quantity);Assert.Equal(15,surcharge.NetAmount);
    }

    [Fact]
    public void Each_Deep_visit_bills_the_company_price_it_froze_and_one_without_a_frozen_price_bills_the_earlier_15_euro()
    {
        // The example from the office: a 45 euro visit made Deep at a 15 euro deep price bills 45 + 15.
        var s=Shift();var first=new DateTime(2026,10,2,8,0,0,DateTimeKind.Utc);var second=first.AddDays(1);var legacy=first.AddDays(2);
        var lines=Calculate(s,Price("PerOccurrence",45,new(2026,10,1)),new(2026,10,1),new(2026,10,31),
            [new(first,first.AddHours(2),BranchId,s.Name,true,false,"Deep",15m),new(second,second.AddHours(2),BranchId,s.Name,true,false,"Deep",20m),
             new(legacy,legacy.AddHours(2),BranchId,s.Name,true,false,"Deep")]);
        Assert.Equal(135,lines.Where(l=>l.PricingMode=="PerOccurrence").Sum(l=>l.NetAmount));
        var deep=lines.Where(l=>l.PricingMode=="DeepCleaning").OrderBy(l=>l.UnitPriceNet).ToArray();
        Assert.Equal(2,deep.Length);
        Assert.Equal((15m,2m,30m),(deep[0].UnitPriceNet,deep[0].Quantity,deep[0].NetAmount!.Value));
        Assert.Equal((20m,1m,20m),(deep[1].UnitPriceNet,deep[1].Quantity,deep[1].NetAmount!.Value));
        Assert.Equal("Deep cleaning surcharge 20.00 EUR × 1",deep[1].Description);
        Assert.NotEqual(deep[0].LineKey,deep[1].LineKey);
    }

    [Fact]
    public void A_completed_SuperDeep_visit_bills_its_frozen_price_on_its_own_line_beside_deep_surcharges()
    {
        // A 45 euro visit made Super deep at a 35 euro price bills 45 + 35; a Deep visit keeps its own deep line.
        var s=Shift();var superDeep=new DateTime(2026,10,2,8,0,0,DateTimeKind.Utc);var deep=superDeep.AddDays(1);var unfinished=superDeep.AddDays(2);
        var lines=Calculate(s,Price("PerOccurrence",45,new(2026,10,1)),new(2026,10,1),new(2026,10,31),
            [new(superDeep,superDeep.AddHours(3),BranchId,s.Name,true,false,"SuperDeep",35m),new(deep,deep.AddHours(2),BranchId,s.Name,true,false,"Deep",15m),
             new(unfinished,unfinished.AddHours(3),BranchId,s.Name,false,false,"SuperDeep",35m)]);
        Assert.Equal(90,lines.Where(l=>l.PricingMode=="PerOccurrence").Sum(l=>l.NetAmount));
        var superLine=Assert.Single(lines,l=>l.PricingMode=="SuperDeepCleaning");
        Assert.Equal((35m,1m,35m,25.5m),(superLine.UnitPriceNet,superLine.Quantity,superLine.NetAmount!.Value,superLine.VatRatePercent));
        Assert.Equal("Super deep cleaning surcharge 35.00 EUR × 1",superLine.Description);
        Assert.Equal([superDeep],superLine.OccurrenceStartsUtc);
        var deepLine=Assert.Single(lines,l=>l.PricingMode=="DeepCleaning");
        Assert.Equal(15m,deepLine.NetAmount);
        Assert.NotEqual(deepLine.LineKey,superLine.LineKey);
    }
}
