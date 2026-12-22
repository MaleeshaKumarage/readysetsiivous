using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Shifts;
using MediatR;

namespace CleaningSuite.Application.Activity;

/// <summary>Names the work order commands sent through MediatR for the activity log.</summary>
public sealed class ActivityNamingBehavior<TRequest, TResponse> : IPipelineBehavior<TRequest, TResponse> where TRequest : notnull
{
    public async Task<TResponse> Handle(TRequest request, RequestHandlerDelegate<TResponse> next, CancellationToken cancellationToken)
    {
        if (ActivityNames.For(request) is not { } name) return await next(cancellationToken);
        using (ActivityScope.DescribeUnlessNamed(name.Action, name.Summary, name.Reason)) return await next(cancellationToken);
    }
}

public static class ActivityNames
{
    public sealed record Name(string Action, string Summary, string? Reason = null);

    public static Name? For(object request) => request switch
    {
        CreateShiftCommand => new("WorkOrder.Created", "Created work order"),
        UpdateShiftCommand => WorkOrderEdited,
        DeactivateShiftCommand => new("WorkOrder.Deactivated", "Deactivated work order"),
        ReactivateShiftCommand => new("WorkOrder.Reactivated", "Reactivated work order"),
        DeleteShiftCommand => new("WorkOrder.Deleted", "Deleted work order"),
        SetShiftQualityCycleTemplateCommand c => c.TemplateId is null
            ? new("WorkOrder.ChecklistRemoved", "Removed checklist template")
            : new("WorkOrder.ChecklistChanged", "Changed checklist template"),
        _ => null,
    };

    public static readonly Name WorkOrderEdited = new("WorkOrder.Edited", "Edited work order");
    public static readonly Name PricingChanged = new("Pricing.Changed", "Changed work order price");
    public static readonly Name BranchPriceChosen = new("Pricing.BranchPriceChosen", "Chose branch price version");
    public static Name VisitPriceChanged(string? reason) => new("Pricing.VisitPriceChanged", "Changed visit price", reason);

    public static IDisposable Use(Name name) => ActivityScope.DescribeUnlessNamed(name.Action, name.Summary, name.Reason);
}
