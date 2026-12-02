using System;
using System.Linq;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Domain.Shifts;
using Xunit;

namespace CleaningSuite.Tests.Shifts;

/// <summary>A main shift visit holds its accepted employee on the visit itself; extra employees add to that employee.</summary>
public class BranchVisitExtraEmployeesRosterTests
{
    private static (Shift Shift, ShiftOccurrenceException Visit) MainVisit(Guid? employee)
    {
        var shift = Shift.Create(Guid.NewGuid(), Guid.NewGuid(), "Main",
            new ShiftSchedule { Type = ShiftScheduleType.DailySameTime, DailyStart = TimeSpan.FromHours(8), DailyEnd = TimeSpan.FromHours(10) },
            null, null, null);
        var start = new DateTime(2030, 1, 7, 6, 0, 0, DateTimeKind.Utc);
        var visit = ShiftOccurrenceException.Create(shift.Id, null, start, start.AddHours(2), ShiftOccurrenceExceptionStatus.Extra, "Visit", employee);
        return (shift, visit);
    }

    [Fact]
    public void Extra_employees_join_the_visits_own_employee()
    {
        var first = Guid.NewGuid(); var second = Guid.NewGuid();
        var (shift, visit) = MainVisit(first);
        var extra = ShiftOccurrenceAssignment.Create(shift.Id, null, visit.Id, OccurrenceAssignmentMode.Add, new[] { second }, "Two cleaners");

        var entry = Assert.Single(ShiftVisitRoster.Resolve(shift.Id, Array.Empty<ShiftOccurrence>(), new[] { visit },
            Array.Empty<ShiftAssignment>(), new[] { extra }));

        Assert.Equal(new[] { first, second }.Order(), entry.EmployeeIds);
        Assert.Equal("Extra employees", entry.AssignmentSource);
    }

    [Fact]
    public void Restoring_the_visit_keeps_its_own_employee()
    {
        var first = Guid.NewGuid();
        var (shift, visit) = MainVisit(first);
        var restored = ShiftOccurrenceAssignment.Create(shift.Id, null, visit.Id, OccurrenceAssignmentMode.Inherit, Array.Empty<Guid>(), "Back to one");

        var entry = Assert.Single(ShiftVisitRoster.Resolve(shift.Id, Array.Empty<ShiftOccurrence>(), new[] { visit },
            Array.Empty<ShiftAssignment>(), new[] { restored }));

        Assert.Equal(new[] { first }, entry.EmployeeIds);
    }

    [Fact]
    public void Extra_employees_stay_when_the_visit_has_no_accepted_employee()
    {
        var second = Guid.NewGuid();
        var (shift, visit) = MainVisit(null);
        var extra = ShiftOccurrenceAssignment.Create(shift.Id, null, visit.Id, OccurrenceAssignmentMode.Add, new[] { second }, "Helper");

        var entry = Assert.Single(ShiftVisitRoster.Resolve(shift.Id, Array.Empty<ShiftOccurrence>(), new[] { visit },
            Array.Empty<ShiftAssignment>(), new[] { extra }));

        Assert.Equal(new[] { second }, entry.EmployeeIds);
    }
}
