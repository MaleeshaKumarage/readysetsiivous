using CleaningSuite.Application.Expenses;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Expenses;
using CleaningSuite.Infrastructure.Persistence;
using CleaningSuite.Tests.QualityCycle;
using Marten;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace CleaningSuite.Tests.Expenses;

// The ledger asks for a month's expenses by payment date. The filter runs in Postgres, so it is checked against a real database.
public class ExpenseRepositoryDatabaseTests
{
    [QualityCycleDatabaseFact]
    public async Task Expenses_are_listed_by_payment_date_month_and_employee_newest_payment_first()
    {
        var services = new ServiceCollection(); services.AddLogging();
        services.AddTestMarten(Environment.GetEnvironmentVariable("QC_TEST_CONNECTION_STRING")!,
            databaseSchemaName: "expenses_" + Guid.NewGuid().ToString("N"));
        using var provider = services.BuildServiceProvider();
        var store = provider.GetRequiredService<IDocumentStore>();
        await store.Storage.ApplyAllConfiguredChangesToDatabaseAsync();
        var tenant = "expenses-" + Guid.NewGuid().ToString("N");
        var context = new Mock<ITenantContext>(); context.SetupGet(x => x.TenantId).Returns(tenant);
        using var session = new TenantSessionFactory(store, context.Object);
        var repository = new ExpenseRepository(session);
        var aino = Guid.NewGuid(); var mika = Guid.NewGuid();
        Expense Make(Guid who, DateOnly paidOn, ExpenseStatus status = ExpenseStatus.Approved) =>
            new() { EmployeeId = who, PaidOn = paidOn, Status = status, AmountGross = 10, Category = ExpenseCategories.Other, Description = "x" };
        var lastDayOfSeptember = Make(aino, new(2026, 9, 30));
        var firstOfOctober = Make(aino, new(2026, 10, 1));
        var lastOfOctober = Make(mika, new(2026, 10, 31), ExpenseStatus.Submitted);
        var november = Make(mika, new(2026, 11, 1));
        foreach (var e in new[] { lastDayOfSeptember, firstOfOctober, lastOfOctober, november }) await repository.SaveAsync(e, default);

        var october = await repository.ListAsync(new ExpenseQuery(PaidFrom: new(2026, 10, 1), PaidTo: new(2026, 10, 31)), default);
        Assert.Equal([lastOfOctober.Id, firstOfOctober.Id], october.Select(e => e.Id).ToArray());

        var mikas = await repository.ListAsync(new ExpenseQuery(EmployeeId: mika), default);
        Assert.Equal([november.Id, lastOfOctober.Id], mikas.Select(e => e.Id).ToArray());

        var waiting = await repository.ListAsync(new ExpenseQuery(Status: ExpenseStatus.Submitted), default);
        Assert.Equal(lastOfOctober.Id, Assert.Single(waiting).Id);

        await repository.DeleteAsync(november.Id, default);
        Assert.Null(await repository.GetAsync(november.Id, default));
    }
}
