namespace CleaningSuite.Api.Activity;

/// <summary>
/// Names a change endpoint for the activity log: the area it belongs to (Invoice, Employee, WorkOrder...) and a
/// short sentence for people, such as "Voided invoice". Every successful call by a person is then logged.
/// </summary>
[AttributeUsage(AttributeTargets.Method, Inherited = false)]
public sealed class ActivityAttribute(string area, string summary) : Attribute
{
    public string Area { get; } = area;
    public string Summary { get; } = summary;
}

/// <summary>A POST, PUT, PATCH or DELETE that changes nothing worth logging, such as a preview or a PDF download.</summary>
[AttributeUsage(AttributeTargets.Method, Inherited = false)]
public sealed class NoActivityAttribute : Attribute;
