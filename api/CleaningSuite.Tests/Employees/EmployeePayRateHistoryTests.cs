using CleaningSuite.Domain.Employees;

namespace CleaningSuite.Tests.Employees;

public class EmployeePayRateHistoryTests
{
    private static readonly DateTime Change = new(2026, 11, 15, 0, 0, 0, DateTimeKind.Utc);

    [Fact]
    public void First_rate_on_a_profile_without_one_also_covers_earlier_work()
    {
        var employee = new Employee();
        employee.SetPayRate(16.5m, Change);
        Assert.Equal(16.5m, employee.PayRate);
        Assert.Equal(16.5m, employee.PayRateAt(Change.AddYears(-1)));
        Assert.Empty(employee.PayRateHistory);
    }

    [Fact]
    public void Changed_rate_applies_from_the_change_and_earlier_work_keeps_the_old_rate()
    {
        var employee = new Employee { PayRate = 15m };
        employee.SetPayRate(18m, Change);
        Assert.Equal(18m, employee.PayRate);
        Assert.Equal(15m, employee.PayRateAt(Change.AddTicks(-1)));
        Assert.Equal(18m, employee.PayRateAt(Change));
        employee.SetPayRate(20m, Change.AddDays(10));
        Assert.Equal(18m, employee.PayRateAt(Change.AddDays(5)));
        Assert.Equal(20m, employee.PayRateAt(Change.AddDays(10)));
        Assert.Equal(3, employee.PayRateHistory.Count);
    }

    [Fact]
    public void Clearing_a_rate_is_recorded_and_earlier_work_keeps_its_rate()
    {
        var employee = new Employee { PayRate = 15m };
        employee.SetPayRate(null, Change);
        Assert.Null(employee.PayRate);
        Assert.Null(employee.PayRateAt(Change.AddDays(1)));
        Assert.Equal(15m, employee.PayRateAt(Change.AddDays(-1)));
    }

    [Fact]
    public void Saving_the_same_rate_adds_no_history()
    {
        var employee = new Employee { PayRate = 15m };
        employee.SetPayRate(15m, Change);
        Assert.Empty(employee.PayRateHistory);
    }
}
