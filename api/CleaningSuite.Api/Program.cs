using System.Text.Json;
using CleaningSuite.Api.Auth;
using CleaningSuite.Api.Tenancy;
using CleaningSuite.Application;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Application.Validation;
using CleaningSuite.Infrastructure.Auth;
using CleaningSuite.Infrastructure.Email;
using CleaningSuite.Infrastructure.Keycloak;
using CleaningSuite.Infrastructure.Persistence;
using FluentValidation;
using JasperFx;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;
using Microsoft.OpenApi.Models;

// Load .env before config builds. dotnet run executes with the project dir as cwd,
// so look in the project dir first, then the repo root. No-op if absent.
foreach (var envPath in new[] { ".env", Path.Combine("..", ".env") })
{
    if (File.Exists(envPath))
    {
        DotNetEnv.Env.Load(envPath);
        break;
    }
}

var builder = WebApplication.CreateBuilder(args);

builder.Services.Configure<Microsoft.AspNetCore.Builder.ForwardedHeadersOptions>(options => CleaningSuite.Api.Middleware.TrustedProxyConfiguration.Configure(options, builder.Configuration));
builder.Services.Configure<CleaningSuite.Api.Middleware.PublicRateLimitOptions>(builder.Configuration.GetSection("PublicRateLimit"));

builder.Services.PostConfigure<Microsoft.AspNetCore.Mvc.ApiBehaviorOptions>(options =>
    options.InvalidModelStateResponseFactory = context => new Microsoft.AspNetCore.Mvc.BadRequestObjectResult(CleaningSuite.Api.RequestErrorText.FromModelState(context.ModelState,
        context.ActionDescriptor.Parameters.Any(p => p.ParameterType == typeof(CleaningSuite.Application.Partners.CreatePartnerRequest)))));
builder.Services.AddControllers().AddJsonOptions(o =>
{
    o.JsonSerializerOptions.PropertyNameCaseInsensitive = true;
    o.JsonSerializerOptions.Converters.Add(new FlexibleTimeSpanConverter());
});
builder.Services.AddSignalR();
builder.Services.AddHttpContextAccessor();
builder.Services.AddOutputCache();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new OpenApiInfo { Title = "Cleaning Suite API", Version = "v1" });
});

var connectionString = builder.Configuration.GetConnectionString("DefaultConnection")
    ?? throw new InvalidOperationException("ConnectionStrings__DefaultConnection missing");

var autoCreate = builder.Configuration.GetValue<AutoCreate?>("Marten:AutoCreateSchemaMode")
    ?? AutoCreate.CreateOrUpdate;

builder.Services.AddCleaningMarten(connectionString, autoCreate);
builder.Services.AddHostedService<MartenSchemaInitializer>();
builder.Services.AddScoped<CleaningSuite.Infrastructure.Persistence.ShiftValidityCorrectionRunner>();
builder.Services.AddScoped<CleaningSuite.Infrastructure.Persistence.StaleAssignmentRepairRunner>();
builder.Services.AddScoped<CleaningSuite.Infrastructure.Persistence.BranchShiftMergeRunner>();
builder.Services.AddScoped<CleaningSuite.Infrastructure.Persistence.AutoAcceptDefaultRunner>();
builder.Services.AddHostedService<CleaningSuite.Api.StartupRepairService>();
if (builder.Configuration.GetValue("BackgroundWorkers:Enabled", true))
    builder.Services.AddHostedService<CleaningSuite.Api.Services.EntertainmentGroupCleanupService>();

builder.Services.AddKeycloakAuth(builder.Configuration);

// Keycloak admin access for tenant provisioning.
builder.Services.AddHttpClient("KeycloakAdmin");
builder.Services.AddSingleton(sp =>
{
    var section = sp.GetRequiredService<IConfiguration>().GetSection("Auth:Keycloak");
    var http = sp.GetRequiredService<IHttpClientFactory>().CreateClient("KeycloakAdmin");
    return new PlatformKeycloakClient(new KeycloakAdminClient(
        http,
        section["AdminServerUrl"] ?? section["ServerUrl"] ?? throw new InvalidOperationException("Auth:Keycloak:ServerUrl missing"),
        section["ProvisionerRealm"] ?? "master",
        section["ProvisionerClientId"] ?? "cleaning-provisioner",
        section["ProvisionerClientSecret"] ?? ""));
});
builder.Services.AddSingleton(sp => new TenantKeycloakClients(
    sp.GetRequiredService<IHttpClientFactory>().CreateClient("KeycloakAdmin"), sp.GetRequiredService<IConfiguration>()));
builder.Services.AddSingleton<IKeycloakProvisioner, KeycloakProvisioner>();
// New tenants' web clients accept the plain-HTTP localhost origin only in Development.
builder.Services.AddSingleton(builder.Environment.IsDevelopment()
    ? CleaningSuite.Application.Tenants.Commands.TenantClientRedirectUris.Development
    : CleaningSuite.Application.Tenants.Commands.TenantClientRedirectUris.Production);
builder.Services.AddSingleton<CleaningSuite.Application.Employees.IEmployeeIdentityProvider, KeycloakEmployeeIdentityProvider>();
builder.Services.AddSingleton<CleaningSuite.Application.Employees.IEmployeeIdentityLock, EmployeeIdentityLock>();
builder.Services.AddScoped<CleaningSuite.Api.Auth.EmployeeAccessGuard>();

builder.Services.AddHttpClient<CleaningSuite.Application.Common.IEmailSender, ResendEmailSender>();

builder.Services.AddSingleton<ITenantStatusCache, CleaningSuite.Api.Tenancy.TenantStatusCache>();
builder.Services.AddScoped<HttpTenantContext>();
builder.Services.AddScoped<ITenantContext>(sp => sp.GetRequiredService<HttpTenantContext>());
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddScoped<ITenantSession, TenantSessionFactory>();
builder.Services.AddScoped<ITenantRegistry, TenantRegistry>();
builder.Services.AddScoped<ITenantProfileRepository, TenantProfileRepository>();
builder.Services.AddScoped<CleaningSuite.Application.Services.IServiceRepository, CleaningSuite.Infrastructure.Persistence.ServiceRepository>();
builder.Services.AddScoped<CleaningSuite.Application.Bookings.IBookingRepository, CleaningSuite.Infrastructure.Persistence.BookingRepository>();
builder.Services.AddScoped<CleaningSuite.Application.Bookings.AvailabilityEngine>();
builder.Services.AddScoped<CleaningSuite.Application.Employees.IEmployeeRepository, CleaningSuite.Infrastructure.Persistence.EmployeeRepository>();
builder.Services.AddScoped<CleaningSuite.Application.Invoicing.IInvoiceRepository, CleaningSuite.Infrastructure.Persistence.InvoiceRepository>();
builder.Services.AddScoped<CleaningSuite.Application.Invoicing.IShiftBillingRepository, CleaningSuite.Infrastructure.Persistence.ShiftBillingRepository>();
builder.Services.AddScoped<CleaningSuite.Application.Invoicing.ShiftBillingSettingsService>();
builder.Services.AddScoped<CleaningSuite.Application.Invoicing.ShiftInvoiceService>();
builder.Services.AddScoped<CleaningSuite.Application.Invoicing.ManualInvoiceService>();
builder.Services.AddScoped<CleaningSuite.Application.Employees.ISpecialPayRepository, CleaningSuite.Infrastructure.Persistence.SpecialPayRepository>();
builder.Services.AddScoped<CleaningSuite.Application.Employees.SpecialPayService>();
builder.Services.AddScoped<CleaningSuite.Application.Finance.FinanceLedgerService>();
builder.Services.AddScoped<CleaningSuite.Infrastructure.Finance.EmployeeWorkSummaryService>();
builder.Services.AddScoped<CleaningSuite.Application.Agreements.IAgreementRepository, CleaningSuite.Infrastructure.Persistence.AgreementRepository>();
builder.Services.AddSingleton<CleaningSuite.Application.Agreements.IAgreementFileStore>(sp =>
    new CleaningSuite.Infrastructure.Agreements.DiskAgreementFileStore(
        builder.Configuration["Uploads:Path"] ?? Path.Combine(Directory.GetCurrentDirectory(), "uploads"),
        sp.GetRequiredService<ILogger<CleaningSuite.Infrastructure.Agreements.DiskAgreementFileStore>>()));
builder.Services.AddSingleton<CleaningSuite.Application.Common.IUploadContentValidator, CleaningSuite.Infrastructure.Uploads.UploadContentValidator>();
builder.Services.AddSingleton<CleaningSuite.Application.Agreements.IAgreementDocumentGenerator, CleaningSuite.Infrastructure.Agreements.AgreementPdfSigner>();

builder.Services.AddScoped<CleaningSuite.Application.Leads.ILeadRepository, CleaningSuite.Infrastructure.Persistence.LeadRepository>();
builder.Services.AddScoped<CleaningSuite.Application.Leads.ILeadFileStore, CleaningSuite.Infrastructure.Leads.DiskLeadFileStore>();
builder.Services.AddScoped<CleaningSuite.Application.Inventory.IInventoryRepository, CleaningSuite.Infrastructure.Persistence.InventoryRepository>();
builder.Services.AddScoped<CleaningSuite.Application.Inventory.IInventoryFileStore, CleaningSuite.Infrastructure.Inventory.DiskInventoryFileStore>();
builder.Services.AddScoped<CleaningSuite.Application.Inventory.InventoryService>();
builder.Services.AddScoped<CleaningSuite.Application.Inventory.InventoryAcknowledgmentService>();
builder.Services.AddScoped<CleaningSuite.Application.Inventory.ISupplyRequestRepository, CleaningSuite.Infrastructure.Persistence.SupplyRequestRepository>();
builder.Services.AddScoped<CleaningSuite.Application.Inventory.SupplyRequestService>();
builder.Services.AddScoped<CleaningSuite.Application.Inventory.EmployeeSupplyService>();
builder.Services.AddScoped<CleaningSuite.Application.Inventory.EmployeeStockService>();
builder.Services.AddScoped<CleaningSuite.Application.Inventory.ApartmentKeyService>();
builder.Services.AddScoped<CleaningSuite.Application.Inventory.OfficeWarningService>();
builder.Services.AddScoped<CleaningSuite.Application.Expenses.IExpenseRepository, CleaningSuite.Infrastructure.Persistence.ExpenseRepository>();
builder.Services.AddScoped<CleaningSuite.Application.Expenses.IExpenseReceiptStore, CleaningSuite.Infrastructure.Expenses.DiskExpenseReceiptStore>();
builder.Services.AddScoped<CleaningSuite.Application.Expenses.ExpenseService>();
builder.Services.AddScoped<CleaningSuite.Application.Leads.LeadService>();
builder.Services.AddScoped<CleaningSuite.Application.Leads.ILeadCollaborationRepository, CleaningSuite.Infrastructure.Persistence.LeadCollaborationRepository>();
builder.Services.AddScoped<CleaningSuite.Application.Leads.ILeadAudioStore, CleaningSuite.Infrastructure.Leads.DiskLeadAudioStore>();
builder.Services.AddScoped<CleaningSuite.Application.Leads.ILeadAudioProbe, CleaningSuite.Infrastructure.Leads.LeadAudioProbe>();
builder.Services.AddScoped<CleaningSuite.Application.Leads.ILeadAdminDirectory, CleaningSuite.Infrastructure.Leads.LeadAdminDirectory>();
builder.Services.AddHttpClient<CleaningSuite.Application.Leads.ILeadReminderTransport, CleaningSuite.Infrastructure.Leads.LeadReminderTransport>();
builder.Services.AddScoped<CleaningSuite.Application.Leads.LeadCollaborationService>();
builder.Services.AddScoped<CleaningSuite.Application.Leads.LeadFollowUpDispatcher>();
if (builder.Configuration.GetValue("BackgroundWorkers:Enabled", true))
    builder.Services.AddHostedService<CleaningSuite.Api.LeadFollowUpWorker>();
if (builder.Configuration.GetValue("BackgroundWorkers:Enabled", true))
    builder.Services.AddHostedService<CleaningSuite.Api.InventoryPhotoRetentionWorker>();


// New repositories for Companies and Shifts.
builder.Services.AddScoped<CleaningSuite.Application.Companies.ICompanyRepository, CleaningSuite.Infrastructure.Persistence.CompanyRepository>();
builder.Services.AddScoped<CleaningSuite.Application.WorkQueue.IWorkQueueReader, CleaningSuite.Infrastructure.Persistence.WorkQueueReader>();
builder.Services.AddScoped<CleaningSuite.Application.Companies.IBranchRepository, CleaningSuite.Infrastructure.Persistence.BranchRepository>();
builder.Services.AddScoped<CleaningSuite.Application.Shifts.IShiftRepository, CleaningSuite.Infrastructure.Persistence.ShiftRepository>();
builder.Services.AddScoped<CleaningSuite.Application.Activity.IActivityLog, CleaningSuite.Infrastructure.Activity.ActivityLog>();
builder.Services.AddScoped<CleaningSuite.Application.Activity.IActivityFeed, CleaningSuite.Infrastructure.Activity.ActivityFeed>();
builder.Services.AddSingleton<CleaningSuite.Application.Activity.IActivityRecorder, CleaningSuite.Infrastructure.Activity.ActivityRecorder>();
builder.Services.AddSingleton<CleaningSuite.Application.Activity.IActivitySessions, CleaningSuite.Infrastructure.Activity.ActivitySessions>();
builder.Services.AddScoped<CleaningSuite.Application.Shifts.IShiftWorkReservation, CleaningSuite.Infrastructure.Persistence.ShiftWorkReservation>();
builder.Services.AddScoped<CleaningSuite.Application.Partners.IPartnerStore, CleaningSuite.Infrastructure.Persistence.PartnerStore>();
builder.Services.AddScoped<CleaningSuite.Application.Partners.PartnerService>();
builder.Services.AddScoped<CleaningSuite.Application.Shifts.BranchVisitService>();
builder.Services.AddScoped<CleaningSuite.Application.Partners.PartnerKeyRequestService>();
builder.Services.AddScoped<CleaningSuite.Application.Partners.IKeyRequestFileStore, CleaningSuite.Infrastructure.Partners.DiskKeyRequestFileStore>();
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<CleaningSuite.Infrastructure.Notifications.PushSettings>();
builder.Services.AddSingleton<CleaningSuite.Application.Notifications.IPushSettings>(sp => sp.GetRequiredService<CleaningSuite.Infrastructure.Notifications.PushSettings>());
builder.Services.AddSingleton<CleaningSuite.Application.Notifications.IPushTransport, CleaningSuite.Infrastructure.Notifications.WebPushTransport>();
builder.Services.AddScoped<CleaningSuite.Application.Notifications.IPushSubscriptions, CleaningSuite.Infrastructure.Notifications.PushSubscriptions>();
builder.Services.AddScoped<CleaningSuite.Application.Notifications.IPushOutbox, CleaningSuite.Infrastructure.Notifications.PushOutbox>();
builder.Services.AddScoped<CleaningSuite.Application.Notifications.IStaffAlerts, CleaningSuite.Infrastructure.Notifications.StaffAlerts>();
builder.Services.AddScoped<CleaningSuite.Application.Notifications.IEmployeeAlerts, CleaningSuite.Infrastructure.Notifications.EmployeeAlerts>();
builder.Services.AddScoped<CleaningSuite.Application.Notifications.IStaffInbox, CleaningSuite.Infrastructure.Notifications.StaffInbox>();
builder.Services.AddScoped<CleaningSuite.Application.Notifications.IPushDeliveryService, CleaningSuite.Infrastructure.Notifications.PushDeliveryService>();
builder.Services.AddScoped<CleaningSuite.Application.Notifications.IPushDeliveryReservation, CleaningSuite.Infrastructure.Notifications.PushDeliveryReservation>();
builder.Services.AddScoped<CleaningSuite.Application.Notifications.PushReminderScheduler>();
builder.Services.AddScoped<CleaningSuite.Infrastructure.Notifications.DailySummaryRunner>();
builder.Services.AddScoped<CleaningSuite.Infrastructure.Notifications.VisitTimingRunner>();
builder.Services.AddScoped<CleaningSuite.Application.Notifications.IPushDeliveryEligibility>(sp => sp.GetRequiredService<CleaningSuite.Application.Notifications.PushReminderScheduler>());
if (builder.Configuration.GetValue<bool>("PushNotifications:Enabled"))
    builder.Services.AddHostedService<CleaningSuite.Api.PushNotificationWorker>();
// The morning summary and late-visit alerts go to the bell, so they run whether or not push is configured.
if (builder.Configuration.GetValue("DailySummary:Enabled", true))
    builder.Services.AddHostedService<CleaningSuite.Api.OfficeAlertsWorker>();

builder.Services.AddScoped<CleaningSuite.Application.Employees.PartnerWorkforceTransitionGuard>();
builder.Services.AddScoped<CleaningSuite.Application.Invoicing.IPartnerInvoiceSource, CleaningSuite.Infrastructure.Partners.PartnerInvoiceSource>();
builder.Services.AddHttpClient<CleaningSuite.Application.Partners.IPartnerNotificationTransport, CleaningSuite.Infrastructure.Partners.PartnerNotificationTransport>();
builder.Services.AddScoped<CleaningSuite.Application.Partners.PartnerNotificationDispatcher>();
builder.Services.AddScoped<CleaningSuite.Application.Partners.IPartnerNotificationReservation, CleaningSuite.Infrastructure.Persistence.PartnerNotificationReservation>();
if (builder.Configuration.GetValue("BackgroundWorkers:Enabled", true))
    builder.Services.AddHostedService<CleaningSuite.Api.PartnerNotificationWorker>();
builder.Services.AddScoped<CleaningSuite.Application.QualityCycle.IQualityCycleRepository, CleaningSuite.Infrastructure.Persistence.QualityCycleRepository>();
builder.Services.AddScoped<CleaningSuite.Application.QualityCycle.IQualityCyclePdfGenerator, CleaningSuite.Infrastructure.QualityCycle.QualityCyclePdfGenerator>();
builder.Services.AddScoped<CleaningSuite.Application.QualityCycle.IQualityCycleDispatcher, CleaningSuite.Application.QualityCycle.QualityCycleDispatcher>();
builder.Services.AddScoped<CleaningSuite.Application.QualityCycle.QualityCycleMonthlyReportService>();
builder.Services.AddScoped<CleaningSuite.Application.QualityCycle.QualityCycleSelectedReportService>();
builder.Services.AddScoped<CleaningSuite.Application.QualityCycle.QualityCycleReportDelivery>();
builder.Services.AddScoped<CleaningSuite.Application.Access.ManagerOperations>();
if (builder.Configuration.GetValue("BackgroundWorkers:Enabled", true))
    builder.Services.AddHostedService<CleaningSuite.Api.QualityCycleWorker>();
builder.Services.AddScoped<CleaningSuite.Application.Entertainment.IEntertainmentRepository, CleaningSuite.Infrastructure.Persistence.EntertainmentRepository>();
builder.Services.AddSingleton<CleaningSuite.Application.Entertainment.IEntertainmentKeyProtector, CleaningSuite.Infrastructure.Entertainment.EntertainmentKeyProtector>();
builder.Services.AddHttpClient("Gemini");
builder.Services.AddSingleton<CleaningSuite.Infrastructure.Entertainment.EntertainmentAiProviderTransport>();
builder.Services.AddSingleton<CleaningSuite.Infrastructure.Entertainment.EntertainmentAiCoordinator>();
builder.Services.AddSingleton<CleaningSuite.Infrastructure.Entertainment.EntertainmentAiPromptQueue>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<CleaningSuite.Infrastructure.Entertainment.EntertainmentAiPromptQueue>());
builder.Services.AddSingleton<CleaningSuite.Infrastructure.Entertainment.QueuedEntertainmentAiService>();
builder.Services.AddSingleton<CleaningSuite.Application.Entertainment.IGeminiSentenceService>(sp => sp.GetRequiredService<CleaningSuite.Infrastructure.Entertainment.QueuedEntertainmentAiService>());
builder.Services.AddSingleton<CleaningSuite.Application.Entertainment.IEntertainmentAnswerEvaluator>(sp => sp.GetRequiredService<CleaningSuite.Infrastructure.Entertainment.QueuedEntertainmentAiService>());
builder.Services.Configure<CleaningSuite.Api.Hubs.GameSessionOptions>(builder.Configuration.GetSection("Entertainment:Rooms"));
builder.Services.AddSingleton<CleaningSuite.Api.Hubs.GameSessionManager>();

builder.Services.AddMediatR(cfg =>
{
    cfg.RegisterServicesFromAssembly(typeof(AssemblyMarker).Assembly);
    cfg.AddOpenBehavior(typeof(CleaningSuite.Application.Activity.ActivityNamingBehavior<,>));
    cfg.AddOpenBehavior(typeof(ValidatorBehavior<,>));
    cfg.AddOpenBehavior(typeof(CleaningSuite.Application.Shifts.SchedulingWriteBehavior<,>));
});
builder.Services.AddValidatorsFromAssembly(typeof(AssemblyMarker).Assembly);

builder.Services.AddAuthorization(options =>
{
    options.AddRealmRolePolicies("admin", "employee", "manager", "partner");
    options.AddRealmRoleAnyPolicy("staff", "admin", "employee", "manager");
    options.AddRealmRoleAnyPolicy("operations", "admin", "manager");
    options.AddPlatformPolicy(builder.Configuration);
});
builder.Services.AddSingleton<IAuthorizationHandler, RealmRoleHandler>();

var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>()
    ?? ["http://localhost:3000"];

builder.Services.AddCors(options =>
{
    options.AddPolicy("SiteOrigins", policy =>
        // Content-Disposition is exposed so the portals can save a downloaded PDF under the name the API gives it.
        policy.WithOrigins(allowedOrigins).AllowAnyHeader().AllowAnyMethod().WithExposedHeaders("Content-Disposition"));
});

builder.Services.AddProblemDetails();
builder.Services.AddExceptionHandler<ValidationExceptionHandler>();
builder.Services.AddExceptionHandler<DefaultExceptionHandler>();

var app = builder.Build();

app.UseForwardedHeaders();

// Health check: liveness only, no DB dependency.
app.MapGet("/healthz", () => Results.Ok(new { status = "ok", utc = DateTime.UtcNow, releaseSha = Environment.GetEnvironmentVariable("APP_RELEASE_SHA") }));

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

// Wrap exception translation too so the audit records the final HTTP outcome.
app.UseMiddleware<PlatformAuditMiddleware>();
app.UseExceptionHandler();
// Sign-in and permission refusals from authentication and authorization have no body; give the
// user the next step. Responses that already carry a body (validation, conflicts) are left alone.
app.UseStatusCodePages(async context =>
{
    var response = context.HttpContext.Response;
    if (response.HasStarted) return;
    var body = response.StatusCode switch
    {
        StatusCodes.Status401Unauthorized => new { title = "Sign in required", status = 401, detail = "Your session has ended or you are not signed in. Sign in again, then retry." },
        StatusCodes.Status403Forbidden => new { title = "Access not allowed", status = 403, detail = "Your account does not have access to this area. Ask an owner to check your access." },
        _ => null,
    };
    if (body is null) return;
    response.ContentType = "application/problem+json";
    await response.WriteAsJsonAsync(body);
});
app.UseCors("SiteOrigins");
app.UseOutputCache();

// Service card images uploaded by admins, served from the uploads folder.
var uploadsPath = app.Configuration["Uploads:Path"] ?? Path.Combine(app.Environment.ContentRootPath, "uploads");
Directory.CreateDirectory(uploadsPath);
app.UseStaticFiles(new StaticFileOptions
{
    FileProvider = new CleaningSuite.Api.PublicUploadsFileProvider(uploadsPath),
    RequestPath = "/uploads",
});

app.UseMiddleware<CleaningSuite.Api.Middleware.PublicRateLimitMiddleware>();
app.UseAuthentication();
app.UseMiddleware<TenantResolutionMiddleware>();
app.UseMiddleware<CleaningSuite.Api.Auth.ActivityActorMiddleware>();
app.UseMiddleware<CleaningSuite.Api.Activity.ActivitySessionMiddleware>();
app.UseAuthorization();
app.UseMiddleware<CleaningSuite.Api.Activity.ActivityRecorderMiddleware>();
app.MapControllers();
app.MapHub<CleaningSuite.Api.Hubs.EntertainmentHub>("/hubs/entertainment");

app.Run();

/// <summary>Builds the Marten schema at startup so newly-added document types (e.g. ShiftAssignment) get their tables created.</summary>
public class MartenSchemaInitializer : Microsoft.Extensions.Hosting.IHostedService
{
    private readonly Marten.IDocumentStore _store;
    private readonly ILogger<MartenSchemaInitializer> _logger;

    public MartenSchemaInitializer(Marten.IDocumentStore store, ILogger<MartenSchemaInitializer> logger)
    {
        _store = store;
        _logger = logger;
    }

    public async Task StartAsync(CancellationToken ct)
    {
        try
        {
            _ = _store.Storage.ToDatabaseScript();
            await _store.Storage.ApplyAllConfiguredChangesToDatabaseAsync();
            await _store.Storage.Database.AssertDatabaseMatchesConfigurationAsync(ct);
        }
        catch (Exception ex)
        {
            _logger.LogCritical(ex, "Marten schema initialization failed; API startup aborted.");
            throw;
        }
    }
    public Task StopAsync(CancellationToken ct) => Task.CompletedTask;
}

public partial class Program;

/// <summary>Accepts "HH:mm" (and "HH:mm:ss") for TimeSpan, e.g. shift times from &lt;input type="time"&gt;.</summary>
public class FlexibleTimeSpanConverter : System.Text.Json.Serialization.JsonConverter<TimeSpan>
{
    public override TimeSpan Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        var s = reader.GetString() ?? throw new JsonException("TimeSpan value missing.");
        if (TimeSpan.TryParseExact(s, @"hh\:mm", System.Globalization.CultureInfo.InvariantCulture, out var ts))
            return ts;
        if (TimeSpan.TryParse(s, System.Globalization.CultureInfo.InvariantCulture, out ts))
            return ts;
        throw new JsonException($"Invalid TimeSpan value: {s}");
    }

    public override void Write(Utf8JsonWriter writer, TimeSpan value, JsonSerializerOptions options)
        => writer.WriteStringValue(value.ToString());
}

/// <summary>Maps FluentValidation failures to RFC 7807 problem details.</summary>
public class ValidationExceptionHandler : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(
        HttpContext context,
        Exception exception,
        CancellationToken ct)
    {
        if (exception is not ValidationException validationException)
            return false;

        context.Response.StatusCode = StatusCodes.Status400BadRequest;
        await context.Response.WriteAsJsonAsync(new ValidationProblemDetails
        {
            Status = StatusCodes.Status400BadRequest,
            Title = "Validation failed",
            // Rules that throw a plain message have no field errors; the message is the only reason the user gets.
            Detail = validationException.Errors.Any() ? null : validationException.Message,
            Errors = validationException.Errors
                .GroupBy(e => e.PropertyName, e => e.ErrorMessage)
                .ToDictionary(g => g.Key, g => g.ToArray()),
        }, ct);
        return true;
    }
}

/// <summary>Fallback: RFC 7807 problem details for everything else.</summary>
public class DefaultExceptionHandler : IExceptionHandler
{
    // A missing record is named in words, never as a type name. The workspace's own details are not something a refresh
    // brings back, so that message says where to enter them.
    public static string NotFoundMessage(string entity) => entity switch
    {
        "TenantProfile" or "TenantRegistration" => "This workspace's company and payment details have not been saved yet. On Invoices, open Company and payment details, save them, then try again.",
        _ => $"That {System.Text.RegularExpressions.Regex.Replace(entity, "(?<=[a-z])(?=[A-Z])", " ").ToLowerInvariant()} could not be found. Refresh the page and try again.",
    };

    public const string InviteSetupMessage = "The invitation could not be sent because sign-in invitations are not set up for this workspace yet. Ask the person who manages your sign-in settings to finish the invitation setup, then send the invitation again.";

    private readonly ILogger<DefaultExceptionHandler> _logger;

    public DefaultExceptionHandler(ILogger<DefaultExceptionHandler> logger) => _logger = logger;

    public async ValueTask<bool> TryHandleAsync(
        HttpContext context,
        Exception exception,
        CancellationToken ct)
    {
        var (status, title) = exception switch
        {
            CleaningSuite.Application.Common.SlugConflictException => (409, "Slug already exists"),
            CleaningSuite.Application.Leads.LeadConflictException => (409, "Lead conflict"),
            CleaningSuite.Application.Inventory.InventoryConflictException => (409, "Inventory conflict"),
            CleaningSuite.Application.Expenses.ExpenseConflictException => (409, "Expense conflict"),
            CleaningSuite.Application.Companies.CompanyConflictException => (409, "Customer business ID conflict"),
            CleaningSuite.Application.Companies.BranchNameConflictException => (409, "Branch name conflict"),
            CleaningSuite.Application.Common.InactiveRecordDeleteConflictException => (409, "Record cannot be deleted"),
            CleaningSuite.Application.Common.UploadPayloadTooLargeException => (413, "Payload too large"),
            BadHttpRequestException { StatusCode: StatusCodes.Status413PayloadTooLarge } => (413, "Payload too large"),
            CleaningSuite.Application.Common.NotFoundException => (404, "Not found"),
            CleaningSuite.Application.Notifications.NotificationEventNotFoundException => (404, "Notification event not found"),
            CleaningSuite.Application.Bookings.SlotConflictException => (409, "Slot conflict"),
            CleaningSuite.Application.Invoicing.InvoiceConflictException => (409, "Invoice conflict"),
            CleaningSuite.Application.Agreements.AgreementConflictException => (409, "Agreement conflict"),
            CleaningSuite.Application.Shifts.ShiftConflictException => (409, "Work order conflict"),
            CleaningSuite.Application.Common.PublicBookingNotFoundException => (404, "Booking not found"),
            CleaningSuite.Application.Common.PublicSigningLinkNotFoundException => (404, "Signing link not found"),
            CleaningSuite.Application.Common.PublicServiceNotOfferedException => (404, "Service not offered"),
            CleaningSuite.Application.Invoicing.Commands.InvoiceNotFoundException => (404, "Invoice not found"),
            CleaningSuite.Application.QualityCycle.QualityCycleConflictException => (409, "Work order task conflict"),
            CleaningSuite.Application.Employees.EmployeeIdentityConflictException => (409, "Employee identity conflict"),
            CleaningSuite.Application.Employees.EmployeeInviteConfigurationException => (503, "Invitations are not set up"),
            CleaningSuite.Application.Employees.EmployeeIdentityProviderException => (502, "Employee login provider unavailable"),
            CleaningSuite.Application.Entertainment.EntertainmentGroupNotFoundException => (404, "Group not found"),
            CleaningSuite.Application.Entertainment.EntertainmentJoinClosedException => (409, "Group has already started"),
            CleaningSuite.Application.Entertainment.EntertainmentGameAlreadyStartedException => (409, "Game has already started"),
            JasperFx.ConcurrencyException => (409, "Conflict — concurrent update, please retry"),
            UnauthorizedAccessException => (403, "Forbidden"),
            _ => (500, "Internal server error"),
        };

        if (status == 500)
            _logger.LogError(exception, "Unhandled exception for {Path}", context.Request.Path);
        // Invitation setup problems name Keycloak settings an office user cannot change. Keep that reason in the log for
        // whoever runs the sign-in service, and tell the user what to do.
        if (exception is CleaningSuite.Application.Employees.EmployeeInviteConfigurationException)
            _logger.LogWarning("Employee invitation setup is incomplete: {Reason}", exception.Message);

        context.Response.StatusCode = status;
        var problem = new ProblemDetails
        {
            Status = status,
            Title = title,
            // A missing record names what was not found and what to do, without echoing an internal id.
            Detail = status == 500 ? null
                : exception is CleaningSuite.Application.Common.NotFoundException notFound
                    ? NotFoundMessage(notFound.Entity)
                : exception is CleaningSuite.Application.Employees.EmployeeInviteConfigurationException
                    ? InviteSetupMessage
                    : exception.Message,
        };
        if (exception is CleaningSuite.Application.Shifts.ShiftConflictException { Conflicts.Count: > 0 } shiftConflict)
            problem.Extensions["conflicts"] = shiftConflict.Conflicts;
        await context.Response.WriteAsJsonAsync(problem, ct);
        return true;
    }
}
