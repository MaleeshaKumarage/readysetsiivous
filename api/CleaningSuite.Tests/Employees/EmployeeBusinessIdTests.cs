using CleaningSuite.Application.Access;
using CleaningSuite.Application.Employees.Commands;
using CleaningSuite.Domain.Employees;
using FluentValidation.TestHelper;

namespace CleaningSuite.Tests.Employees;

// A freelancer employee can carry a Finnish business ID (1234567-8). It is optional, and it is checked in the same
// format as a company's business ID.
public class EmployeeBusinessIdTests
{
    private readonly EmployeeFieldsValidator _validator = new();

    private static EmployeeFields Fields(string? businessId) => new(
        Email: "freelancer@example.com", FirstName: "Niroshan", LastName: "Nanayakkara", Phone: "", Role: Employee.RoleEmployee,
        ColorHex: null, DefaultHours: new(), Skills: new(), ServiceAreas: new(), PayRate: 16.5m, Certifications: new(), Notes: null,
        BusinessId: businessId);

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("1234567-8")]
    public void Business_id_is_optional_and_accepts_the_finnish_format(string? businessId)
    {
        _validator.TestValidate(Fields(businessId)).ShouldNotHaveValidationErrorFor(x => x.BusinessId);
    }

    [Theory]
    [InlineData("12345678")]
    [InlineData("1234567-")]
    [InlineData("123456-78")]
    [InlineData("FI1234567-8")]
    public void Business_id_that_is_not_in_the_finnish_format_is_refused(string businessId)
    {
        _validator.TestValidate(Fields(businessId)).ShouldHaveValidationErrorFor(x => x.BusinessId)
            .WithErrorMessage("Business ID must look like 1234567-8: seven digits, a dash and one check digit. Check the registration, then try again.");
    }

    [Fact]
    public void The_employee_response_carries_the_business_id_and_defaults_to_empty()
    {
        var freelancer = new Employee { Id = Guid.NewGuid(), Email = "freelancer@example.com", FirstName = "Niroshan", LastName = "Nanayakkara", BusinessId = "1234567-8" };
        var employee = new Employee { Id = Guid.NewGuid(), Email = "employee@example.com", FirstName = "Aino", LastName = "Korhonen" };

        Assert.Equal("1234567-8", AdminResponses.Employee(freelancer).BusinessId);
        Assert.Equal("", AdminResponses.Employee(employee).BusinessId);
    }
}
