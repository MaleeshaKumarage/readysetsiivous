using CleaningSuite.Application.QualityCycle;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Domain.Shifts;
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
        SaveShiftOccurrenceExceptionCommand c => c.Status switch
        {
            ShiftOccurrenceExceptionStatus.CustomerCancelled => new("Visit.Cancelled", "Cancelled visit (customer)", c.Reason),
            ShiftOccurrenceExceptionStatus.CompanyCancelled => new("Visit.Cancelled", "Cancelled visit (company)", c.Reason),
            ShiftOccurrenceExceptionStatus.Extra when c.Id is null => new("Visit.Added", "Added visit", c.Reason),
            ShiftOccurrenceExceptionStatus.Moved => new("Visit.Moved", "Moved or changed visit", c.Reason),
            _ => new("Visit.Changed", "Changed visit", c.Reason),
        },
        DeleteShiftOccurrenceExceptionCommand => new("Visit.ChangeRemoved", "Removed a visit change"),
        ReorderVisitsCommand c => new("Visit.Reordered", "Reordered visits for a shorter drive", c.Reason),
        CancelManualVisitCommand c => new("Visit.Cancelled", c.Status == ShiftOccurrenceExceptionStatus.CustomerCancelled
            ? "Cancelled visit (customer)" : "Cancelled visit (company)", c.Reason),
        RestoreManualVisitCommand => new("Visit.Restored", "Restored cancelled visit"),
        SetVisitAssigneesCommand c => new("Visit.EmployeesChanged",
            c.FromThisDate ? "Changed employees from this visit on" : "Changed visit employees", c.Reason),
        AssignEmployeeToShiftCommand => new("Assignment.Added", "Assigned employee"),
        RemoveEmployeeFromShiftCommand => new("Assignment.Removed", "Removed employee"),
        StartQualityCycleFormCommand => new("VisitWork.Started", "Started visit"),
        EndQualityCycleFormCommand => new("VisitWork.Finished", "Finished visit"),
        SubmitQualityCycleFormCommand => new("VisitWork.ChecklistSubmitted", "Submitted visit checklist"),
        DispatchQualityCycleFormsCommand => new("VisitWork.ChecklistsPrepared", "Prepared visit checklists"),
        _ => null,
    };

    public static readonly Name WorkOrderEdited = new("WorkOrder.Edited", "Edited work order");
    public static readonly Name PricingChanged = new("Pricing.Changed", "Changed work order price");
    public static readonly Name BranchPriceChosen = new("Pricing.BranchPriceChosen", "Chose branch price version");
    public static Name VisitPriceChanged(string? reason) => new("Pricing.VisitPriceChanged", "Changed visit price", reason);

    public static Name CleaningTypeChanged(string? type) =>
        new("Visit.CleaningTypeChanged", string.IsNullOrWhiteSpace(type) ? "Changed visit cleaning type" : $"Changed visit cleaning type to {type}");

    public static IDisposable Use(Name name) => ActivityScope.DescribeUnlessNamed(name.Action, name.Summary, name.Reason);
}
