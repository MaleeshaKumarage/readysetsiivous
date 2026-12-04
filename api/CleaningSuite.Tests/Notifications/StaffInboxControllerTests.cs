using System.Security.Claims;
using CleaningSuite.Api.Controllers;
using CleaningSuite.Application.Notifications;
using CleaningSuite.Domain.Employees;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace CleaningSuite.Tests.Notifications;

// The bell on every office page reads the inbox. A staff sign-in without an employee profile has nothing saved,
// so it gets an empty inbox instead of an error; a profile that is not the signed-in person's is still refused.
public class StaffInboxControllerTests
{
    private static StaffInboxController Controller(Mock<IStaffInbox> inbox, Employee? employee, string subject = "kc-admin")
    {
        var controller = new StaffInboxController(inbox.Object);
        controller.ControllerContext = new() { HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("sub", subject)], "test")) } };
        if (employee is not null) controller.HttpContext.Items["Employee"] = employee;
        return controller;
    }

    [Fact]
    public async Task A_staff_sign_in_without_an_employee_profile_gets_an_empty_inbox()
    {
        var inbox = new Mock<IStaffInbox>();
        var result = Assert.IsType<OkObjectResult>(await Controller(inbox, null).Get(default));
        var page = Assert.IsType<StaffInboxPage>(result.Value);
        Assert.Equal(0, page.Unread);
        Assert.Empty(page.Items);
        inbox.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task The_signed_in_admin_reads_their_own_inbox()
    {
        var admin = new Employee { Role = Employee.RoleAdmin, IsActive = true, KeycloakUserId = "kc-admin" };
        var inbox = new Mock<IStaffInbox>();
        inbox.Setup(i => i.ListAsync(admin.Id, It.IsAny<CancellationToken>())).ReturnsAsync(new StaffInboxPage(1, []));
        var result = Assert.IsType<OkObjectResult>(await Controller(inbox, admin).Get(default));
        Assert.Equal(1, Assert.IsType<StaffInboxPage>(result.Value).Unread);
    }

    [Fact]
    public async Task A_profile_linked_to_another_sign_in_is_refused()
    {
        var admin = new Employee { Role = Employee.RoleAdmin, IsActive = true, KeycloakUserId = "kc-someone-else" };
        var inbox = new Mock<IStaffInbox>();
        Assert.IsType<ForbidResult>(await Controller(inbox, admin).Get(default));
        inbox.VerifyNoOtherCalls();
    }
}
