using System.Security.Claims;
using CleaningSuite.Api.Auth;
using CleaningSuite.Application.Activity;
using CleaningSuite.Domain.Activity;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Infrastructure.Activity;
using Microsoft.AspNetCore.Http;

namespace CleaningSuite.Tests.Activity;

public class ActivityScopeTests
{
    [Fact]
    public void With_nothing_set_the_actor_is_System()
    {
        Assert.Equal(ActivityActorSnapshot.KindSystem, ActivityScope.Current.Actor.Name);
        Assert.Null(ActivityScope.Current.Action);
    }

    [Fact]
    public void Describe_keeps_the_person_and_disposing_restores_the_previous_state()
    {
        using (ActivityScope.BeginActor(new ActivityActorSnapshot { Name = "Anna", Role = "admin" }))
        {
            using (ActivityScope.Describe("Visit.Moved", "Moved visit", " "))
            {
                Assert.Equal("Anna", ActivityScope.Current.Actor.Name);
                Assert.Equal("Visit.Moved", ActivityScope.Current.Action);
                Assert.Null(ActivityScope.Current.Reason);
            }
            Assert.Null(ActivityScope.Current.Action);
            Assert.Equal("Anna", ActivityScope.Current.Actor.Name);
        }
        Assert.Equal(ActivityActorSnapshot.KindSystem, ActivityScope.Current.Actor.Name);
    }

    [Fact]
    public void A_background_job_is_logged_as_System_with_its_name()
    {
        using var _ = ActivityScope.BeginSystem("Stale assignment repair");
        Assert.Equal("System (Stale assignment repair)", ActivityScope.Current.Actor.Name);
        Assert.Equal(ActivityActorSnapshot.KindSystem, ActivityScope.Current.Actor.Role);
    }

    [Fact]
    public void The_request_actor_is_the_signed_in_employee_with_their_role()
    {
        var employee = new Employee { FirstName = "Mia", LastName = "Manager", Role = Employee.RoleManager };
        var context = new DefaultHttpContext();
        context.Items["Employee"] = employee;
        var actor = ActivityActorMiddleware.ActorFor(context);
        Assert.Equal("Mia Manager", actor.Name);
        Assert.Equal(Employee.RoleManager, actor.Role);
        Assert.Equal(employee.Id, actor.EmployeeId);
    }

    [Fact]
    public void A_signed_in_owner_without_an_employee_record_is_named_from_the_login()
    {
        var context = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("name", "Olli Owner"), new Claim("realm_access", "{\"roles\":[\"admin\"]}")], "test")),
        };
        var actor = ActivityActorMiddleware.ActorFor(context);
        Assert.Equal("Olli Owner", actor.Name);
        Assert.Equal(Employee.RoleAdmin, actor.Role);
        Assert.Null(actor.EmployeeId);
    }

    [Fact]
    public void An_anonymous_request_is_a_website_visitor()
    {
        var actor = ActivityActorMiddleware.ActorFor(new DefaultHttpContext());
        Assert.Equal(ActivityActorSnapshot.KindPublic, actor.Role);
    }

    [Fact]
    public async Task The_request_actor_reaches_code_awaited_inside_the_request()
    {
        var context = new DefaultHttpContext();
        context.Items["Employee"] = new Employee { FirstName = "Anna", LastName = "Admin", Role = Employee.RoleAdmin };
        string? seen = null;
        await new ActivityActorMiddleware(async _ => { await Task.Yield(); seen = ActivityScope.Current.Actor.Name; }).InvokeAsync(context);
        Assert.Equal("Anna Admin", seen);
        Assert.Equal(ActivityActorSnapshot.KindSystem, ActivityScope.Current.Actor.Name);
    }

    [Fact]
    public void Long_values_are_cut_and_lists_are_kept_whole()
    {
        var fields = WorkOrderActivityListener.Fields("{\"Id\":\"x\",\"Name\":\"" + new string('a', 900) + "\",\"Tags\":[1,2],\"Schedule\":{\"Type\":2}}");
        Assert.False(fields.ContainsKey("Id"));
        Assert.Equal(501, fields["Name"]!.Length);
        Assert.Equal("[1,2]", fields["Tags"]);
        Assert.Equal("2", fields["Schedule.Type"]);
    }
}
