using CleaningSuite.Domain.Agreements;
using CleaningSuite.Domain.Bookings;
using CleaningSuite.Domain.Common;
using CleaningSuite.Domain.Companies;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Entertainment;
using CleaningSuite.Domain.Invoicing;
using CleaningSuite.Domain.QualityCycle;
using CleaningSuite.Domain.Services;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Domain.Tenants;
using CleaningSuite.Infrastructure.Entertainment;
using JasperFx;
using Marten;
using Marten.Newtonsoft;
using Microsoft.Extensions.DependencyInjection;

namespace CleaningSuite.Infrastructure.Persistence;

public static class MartenConfig
{
    public const string CompanyBusinessIdIndexName = "mt_doc_company_uidx_business_id";
    public const string InventoryLocationNameIndexName = "mt_doc_inventorylocation_uidx_normalized_name";
    public const string InventoryItemNameIndexName = "mt_doc_inventoryitem_uidx_normalized_name";
    /// <summary>
    /// Registers Marten with conjoined multi-tenancy. Every document lives in a
    /// tenant partition; the "registry" partition holds TenantRegistration docs.
    /// </summary>
    public static IServiceCollection AddCleaningMarten(
        this IServiceCollection services,
        string connectionString,
        AutoCreate autoCreate = AutoCreate.CreateOrUpdate,
        string? databaseSchemaName = null)
    {
        var options = new StoreOptions();
        if (databaseSchemaName is not null) options.DatabaseSchemaName = databaseSchemaName;
        // Keep existing JSON, document/session behavior and event schema defaults
        // while taking the patched LINQ provider and .NET10-compatible runtime.
        options.RestoreV8Defaults();
        options.UseNewtonsoftForSerialization();
        options.Connection(connectionString);
        options.AutoCreateSchemaObjects = autoCreate;

        // Conjoined tenancy: shared tables with tenant_id column.
        options.Policies.AllDocumentsAreMultiTenanted();

        options.Policies.ForAllDocuments(doc =>
            doc.UseOptimisticConcurrency = true);

        options.Schema.For<CleaningSuite.Domain.Notifications.PushDevice>().Index(x => x.EmployeeId);
        options.Schema.For<CleaningSuite.Domain.Notifications.PushIntent>().Index(x => x.DueUtc).Index(x => x.EmployeeId);
        options.Schema.For<CleaningSuite.Domain.Notifications.PushDelivery>().Index(x => x.NextAttemptUtc).Index(x => x.State);

        options.Schema.For<Booking>()
            .Index(x => x.StartUtc)
            .Index(x => x.EmployeeId)
            .Index(x => x.BookingNumber);

        options.Schema.For<Service>().Index(x => x.Slug);
        options.Schema.For<Invoice>().Index(x => x.InvoiceNumber);
        options.Schema.For<CleaningSuite.Domain.Leads.Lead>().Index(x => x.UpdatedUtc).Index(x => x.Fields.Name).Index(x => x.Fields.BusinessId).Index(x => x.Fields.Status);
        options.Schema.For<CleaningSuite.Domain.Leads.LeadVoiceNote>().Index(x => x.LeadId);
        options.Schema.For<CleaningSuite.Domain.Inventory.InventoryLocation>().Index(x => x.IsActive)
            .UniqueIndex(Marten.Schema.UniqueIndexType.Computed, InventoryLocationNameIndexName, Marten.Schema.Indexing.Unique.TenancyScope.PerTenant, x => x.NormalizedName);
        options.Schema.For<CleaningSuite.Domain.Inventory.InventoryItem>().Index(x => x.IsActive)
            .UniqueIndex(Marten.Schema.UniqueIndexType.Computed, InventoryItemNameIndexName, Marten.Schema.Indexing.Unique.TenancyScope.PerTenant, x => x.NormalizedName);
        options.Schema.For<CleaningSuite.Domain.Inventory.InventoryUsage>().Index(x => x.EmployeeId).Index(x => x.TakenUtc);
        options.Schema.For<CleaningSuite.Domain.Shifts.CancelledVisit>().Index(x => x.ShiftId).Index(x => x.StartUtc);
        options.Schema.For<CleaningSuite.Domain.Inventory.SupplyRequest>().Index(x => x.EmployeeId).Index(x => x.Status).Index(x => x.CreatedUtc);
        options.Schema.For<CleaningSuite.Domain.Inventory.StockMove>().Index(x => x.EmployeeId).Index(x => x.ToEmployeeId!).Index(x => x.Status);
        options.Schema.For<CleaningSuite.Domain.Inventory.ApartmentKey>().Index(x => x.CompanyId).Index(x => x.BranchId)
            .UniqueIndex(Marten.Schema.UniqueIndexType.Computed, "mt_doc_apartmentkey_uidx_tag", Marten.Schema.Indexing.Unique.TenancyScope.PerTenant, x => x.TagNumber)
            .UniqueIndex(Marten.Schema.UniqueIndexType.Computed, "mt_doc_apartmentkey_uidx_number", Marten.Schema.Indexing.Unique.TenancyScope.PerTenant, x => x.UniqueNumber);
        options.Schema.For<CleaningSuite.Domain.Expenses.Expense>().Index(x => x.EmployeeId).Index(x => x.Status).Index(x => x.PaidOn);
        options.Schema.For<CleaningSuite.Domain.Inventory.InventoryAcknowledgment>().Index(x => x.CompanyId).Index(x => x.BatchId).Index(x => x.CreatedUtc);
        options.Schema.For<CleaningSuite.Domain.Leads.LeadFollowUp>().Index(x => x.LeadId).Index(x => x.NextCheckUtc).Index(x => x.State);
        options.Schema.For<CleaningSuite.Domain.Leads.LeadFollowUpDelivery>().Index(x => x.LeadId).Index(x => x.FollowUpId);
        options.Schema.For<ShiftBillingProfile>();
        options.Schema.For<CleaningSuite.Domain.Partners.PartnerCleaningRequest>().Index(x => x.CompanyId).Index(x => x.BranchId).Index(x => x.OfferedEmployeeId);
        options.Schema.For<CleaningSuite.Domain.Partners.PartnerChangeRequest>().Index(x => x.CompanyId).Index(x => x.BranchId);
        options.Schema.For<CleaningSuite.Domain.Partners.PartnerNotification>().Index(x => x.NextAttemptUtc).Index(x => x.State);
        options.Schema.For<Employee>().Index(x => x.KeycloakUserId).UniqueIndex(Marten.Schema.UniqueIndexType.Computed, "mt_doc_employee_uidx_keycloak_identity_key", Marten.Schema.Indexing.Unique.TenancyScope.PerTenant, x => x.KeycloakIdentityKey!);

        options.Schema.For<Company>()
            .UniqueIndex(Marten.Schema.UniqueIndexType.Computed, CompanyBusinessIdIndexName,
                Marten.Schema.Indexing.Unique.TenancyScope.PerTenant, x => x.BusinessId)
            .Index(x => x.Name);

        options.Schema.For<Branch>()
            .Index(x => x.CompanyId)
            .Index(x => x.Name);

        options.Schema.For<Shift>()
            .Index(x => x.CompanyId)
            .Index(x => x.BranchId)
            .Index(x => x.Tab);

        options.Schema.For<CleaningSuite.Domain.Activity.ActivityEntry>()
            .Index(x => x.SubjectId)
            .Index(x => x.OccurredUtc)
            .Index(x => x.Actor.EmployeeId);
        options.Schema.For<CleaningSuite.Domain.Activity.ActivitySession>()
            .Index(x => x.SignedInUtc);
        // Every save that changes a work order or one of its records also writes its activity entry.
        options.Listeners.Add(new CleaningSuite.Infrastructure.Activity.WorkOrderActivityListener());
        // Saves made during an API call to employees, customers, branches and invoices add their field changes to that call's entry.
        options.Listeners.Add(new CleaningSuite.Infrastructure.Activity.RecordChangeListener());

        options.Schema.For<DeletedShift>();
        options.Schema.For<BranchShiftMergeRecord>();
        options.Schema.For<ShiftOccurrenceAssignment>().Index(x => x.ShiftId);

        options.Schema.For<ShiftAssignment>()
            .Index(x => x.ShiftId)
            .Index(x => x.EmployeeId);

        options.Schema.For<VisitCleaningChoice>().Index(x => x.ShiftId);
        options.Schema.For<CleaningSuite.Domain.Employees.SpecialPayAgreement>().Index(x => x.EmployeeId);

        options.Schema.For<ShiftOccurrenceException>()
            .Index(x => x.ShiftId)
            .Index(x => x.OriginalStartUtc)
            .Index(x => x.StartUtc);

        options.Schema.For<QualityCycleTemplate>()
            .Index(x => x.CompanyId)
            .Index(x => x.BranchId);

        options.Schema.For<QualityCycleForm>()
            .UniqueIndex(x => x.Token)
            .Index(x => x.ShiftId)
            .Index(x => x.EmployeeId)
            .Index(x => x.ShiftOccurrenceUtc);

        options.Schema.For<QualityCycleReportShare>().UniqueIndex(x => x.Token);
        options.Schema.For<EntertainmentGroup>()
            .UniqueIndex(x => x.JoinKey);

        options.Schema.For<EntertainmentPlayer>()
            .Index(x => x.GroupId);

        options.Schema.For<EntertainmentRound>()
            .Index(x => x.GroupId);
        options.Schema.For<EntertainmentSentenceReservation>().Index(x => x.GroupId);
        // Account-level provider quota timestamps shared by all game groups.
        options.Schema.For<EntertainmentAiUsageWindow>();

        // Include documents otherwise discovered only on their first repository call.
        options.Schema.For<Agreement>();
        options.Schema.For<AgreementAssociationRepairAudit>();
        options.Schema.For<AgreementEmployeeMoveAudit>();
        options.Schema.For<TenantProfile>();
        options.Schema.For<Counter>();

        // Registry partition: unique slug across all tenants.
        options.Schema.For<TenantRegistration>().UniqueIndex(x => x.Slug);

        services.AddMarten(options).UseIdentitySessions();

        return services;
    }
}
