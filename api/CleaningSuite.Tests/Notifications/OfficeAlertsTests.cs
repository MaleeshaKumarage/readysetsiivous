using CleaningSuite.Application.Agreements;
using CleaningSuite.Application.Agreements.Commands;
using CleaningSuite.Application.Bookings;
using CleaningSuite.Application.Bookings.Commands;
using CleaningSuite.Application.Common;
using CleaningSuite.Application.Notifications;
using CleaningSuite.Application.Partners;
using CleaningSuite.Application.Services;
using CleaningSuite.Application.Shifts;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Agreements;
using CleaningSuite.Domain.Bookings;
using CleaningSuite.Domain.Employees;
using CleaningSuite.Domain.Notifications;
using CleaningSuite.Domain.Services;
using CleaningSuite.Domain.Shifts;
using CleaningSuite.Domain.Tenants;
using CleaningSuite.Infrastructure.Notifications;
using CleaningSuite.Infrastructure.Persistence;
using CleaningSuite.Tests.QualityCycle;
using Marten;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

using BranchFixture = CleaningSuite.Tests.Partners.BranchMainShiftDatabaseTests.Fixture;
using PushFixture = CleaningSuite.Tests.PushReminderDatabaseTests.Fixture;

namespace CleaningSuite.Tests.Notifications;

// Office alerts for events outside the visit work: website bookings and cancellations, signed agreements (administrators
// only), accepted visit offers and partner key and change requests (administrators and managers).
public class OfficeAlertsTests
{
    private sealed class Clock(DateTimeOffset now) : TimeProvider { public override DateTimeOffset GetUtcNow() => now; }
    private sealed record Sent(string Kind, string Key, string? Detail);

    private static (Mock<IStaffAlerts> Mock, List<Sent> Sent) Alerts()
    {
        var sent = new List<Sent>();
        var alerts = new Mock<IStaffAlerts>();
        alerts.Setup(x => x.SendAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .Callback((string kind, string key, string? detail, CancellationToken _) => sent.Add(new(kind, key, detail))).Returns(Task.CompletedTask);
        return (alerts, sent);
    }

    [Fact]
    public void Alert_texts_name_the_booking_and_shorten_long_messages()
    {
        Assert.Equal("RSS-2026-000042: Home cleaning, 15 Dec 12:00, Matti Virtanen.", OfficeAlerts.BookingText("RSS-2026-000042", "Home cleaning", "2026-12-15", "12:00", "Matti Virtanen"));
        Assert.Equal("RSS-2026-000042: 15 Dec 12:00.", OfficeAlerts.BookingText("RSS-2026-000042", " ", "2026-12-15", "12:00", null));
        Assert.Equal("\"Please clean the balcony too.\"", OfficeAlerts.Quote("  Please clean\nthe   balcony too. "));
        var quoted = OfficeAlerts.Quote(new string('a', 300));
        Assert.Equal(142, quoted.Length); Assert.EndsWith("…\"", quoted);
    }

    [Fact]
    public void Bookings_and_agreements_are_for_administrators_only_and_the_rest_for_all_office_staff()
    {
        var admin = NotificationEvents.For(cleaner: false, staff: true, admin: true).Select(e => e.Key).ToList();
        var manager = NotificationEvents.For(cleaner: false, staff: true, admin: false).Select(e => e.Key).ToList();
        foreach (var kind in new[] { OfficeAlerts.BookingNew, OfficeAlerts.BookingCancelled, OfficeAlerts.AgreementSigned })
        {
            Assert.Contains(kind, admin); Assert.DoesNotContain(kind, manager); Assert.True(NotificationEvents.IsAdminOnly(kind));
        }
        foreach (var kind in new[] { OfficeAlerts.VisitOfferAccepted, OfficeAlerts.PartnerKeyRequest, OfficeAlerts.PartnerChangeRequested })
        {
            Assert.Contains(kind, manager); Assert.False(NotificationEvents.IsAdminOnly(kind)); Assert.True(StaffAlertCopy.Knows(kind));
        }
        Assert.Equal("/admin/bookings/", StaffAlertCopy.For(OfficeAlerts.BookingNew).Link);
        Assert.Equal("/manager/work-queue/", StaffAlertCopy.PathFor(StaffAlertCopy.For(OfficeAlerts.PartnerKeyRequest).Link, manager: true));
    }

    [Fact]
    public async Task A_new_website_booking_is_announced_once_and_a_recovered_retry_is_not()
    {
        var (alerts, sent) = Alerts();
        var bookings = new Mock<IBookingRepository>(); var services = new Mock<IServiceRepository>(); var profiles = new Mock<ITenantProfileRepository>(); var context = new Mock<ITenantContext>();
        var service = new Service { DurationMinutes = 60, PriceNet = 50, Name = new() { Values = new() { ["en"] = "Home cleaning", ["fi"] = "Kotisiivous" } } };
        context.SetupGet(x => x.TenantId).Returns("tenant");
        services.Setup(x => x.GetByIdAsync(service.Id, It.IsAny<CancellationToken>())).ReturnsAsync(service);
        profiles.Setup(x => x.GetAsync("tenant", It.IsAny<CancellationToken>())).ReturnsAsync(new TenantProfile { TimeZoneId = "Europe/Helsinki" });
        bookings.Setup(x => x.FindOverlappingAsync(It.IsAny<DateTime>(), It.IsAny<DateTime>(), null, It.IsAny<CancellationToken>())).ReturnsAsync(Array.Empty<Booking>());
        bookings.Setup(x => x.NextCounterAsync(It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync(42);
        Booking? saved = null;
        bookings.Setup(x => x.SaveAsync(It.IsAny<Booking>(), It.IsAny<CancellationToken>())).Callback<Booking, CancellationToken>((b, _) => saved = b).Returns(Task.CompletedTask);
        bookings.Setup(x => x.GetByIdAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>())).ReturnsAsync((Guid id, CancellationToken _) => saved?.Id == id ? saved : null);
        var engine = new AvailabilityEngine(services.Object, bookings.Object, profiles.Object, new Clock(new DateTimeOffset(2026, 10, 13, 7, 0, 0, TimeSpan.Zero)));
        var handler = new CreatePublicBookingHandler(context.Object, services.Object, bookings.Object, engine, alerts.Object);
        var request = new CreatePublicBookingCommand("2026-10-14", "12:00", service.Id, "Matti Virtanen", "123", null, "Street", "00100", "Helsinki", null) { IdempotencyKey = new string('B', 64) };

        await handler.Handle(request, default);
        await handler.Handle(request, default);

        var alert = Assert.Single(sent);
        Assert.Equal(OfficeAlerts.BookingNew, alert.Kind);
        Assert.Equal("RSS-2026-000042: Home cleaning, 14 Oct 12:00, Matti Virtanen.", alert.Detail);
    }

    [Fact]
    public async Task A_customer_cancellation_is_announced_and_a_refused_one_is_not()
    {
        var (alerts, sent) = Alerts();
        var key = BookingManagementKey.Generate();
        var booking = new Booking { BookingNumber = "RSS-2026-000042", ManagementKeyHash = BookingManagementKey.Hash(key), StartLocalDate = "2026-12-15", StartLocalTime = "12:00",
            Service = new() { NameEn = "Home cleaning", NameFi = "Kotisiivous" }, Customer = new() { Name = "Matti Virtanen", Phone = "123" } };
        var repository = new Mock<IBookingRepository>();
        repository.Setup(x => x.GetByNumberAsync("RSS-2026-000042", It.IsAny<CancellationToken>())).ReturnsAsync(booking);
        var handler = new CancelPublicBookingHandler(repository.Object, alerts.Object);

        await Assert.ThrowsAsync<PublicBookingNotFoundException>(() => handler.Handle(new("RSS-2026-000042", BookingManagementKey.Generate()), default));
        Assert.Empty(sent);
        await handler.Handle(new("RSS-2026-000042", key), default);
        Assert.Equal(new Sent(OfficeAlerts.BookingCancelled, booking.Id.ToString("N"), "RSS-2026-000042: Home cleaning, 15 Dec 12:00, Matti Virtanen."), Assert.Single(sent));
    }

    [Theory]
    [InlineData(1, true)]
    [InlineData(2, false)]
    public async Task An_agreement_is_announced_when_the_last_signer_signs(int signers, bool announced)
    {
        var (alerts, sent) = Alerts();
        var agreement = new Agreement { Slug = "readysetsiivous", Title = "Cleaning agreement 2027", Status = Agreement.StatusPartiallySigned, OriginalPdfPath = "/u/original.pdf" };
        for (var i = 0; i < signers; i++) agreement.Signers.Add(new Signer { Name = $"S{i}", Email = $"s{i}@x.fi", Token = $"tok{i}", Status = Signer.StatusPending });
        var repo = new Mock<IAgreementRepository>();
        repo.Setup(r => r.FindBySignerTokenAsync("readysetsiivous", "tok0", It.IsAny<CancellationToken>())).ReturnsAsync(agreement);
        var store = new Mock<IAgreementFileStore>();
        store.Setup(s => s.SaveSignatureAsync("readysetsiivous", agreement.Id, It.IsAny<Guid>(), It.IsAny<byte[]>(), It.IsAny<CancellationToken>())).ReturnsAsync("/u/sig.png");
        store.Setup(s => s.SaveSignedAsync("readysetsiivous", agreement.Id, It.IsAny<Stream>(), It.IsAny<CancellationToken>())).ReturnsAsync("/u/signed.pdf");
        var generator = new Mock<IAgreementDocumentGenerator>();
        generator.Setup(g => g.GenerateSignedPdfAsync("/u/original.pdf", It.IsAny<IReadOnlyList<Signer>>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .Callback<string, IReadOnlyList<Signer>, string, CancellationToken>((_, _, output, _) => File.WriteAllBytes(output, [1, 2, 3])).Returns(Task.CompletedTask);
        var tenant = new Mock<ITenantContext>(); tenant.SetupGet(x => x.TenantId).Returns("readysetsiivous");

        await new SignAgreementHandler(tenant.Object, repo.Object, store.Object, generator.Object, new Mock<IUploadContentValidator>().Object, alerts.Object)
            .Handle(new SignAgreementCommand("tok0", "Signer", [1, 2, 3]), default);

        if (!announced) { Assert.Empty(sent); return; }
        Assert.Equal(new Sent(OfficeAlerts.AgreementSigned, agreement.Id.ToString("N"), "\"Cleaning agreement 2027\", 1 signer."), Assert.Single(sent));
    }
}

[Collection("Database integration")]
public class OfficeAlertsDatabaseTests
{
    [QualityCycleDatabaseFact]
    public async Task A_booking_alert_reaches_administrators_only_and_the_sender_never_throws()
    {
        using var f = await PushFixture.Create();
        var admin = new Employee { Role = Employee.RoleAdmin, IsActive = true, KeycloakUserId = "admin-b" };
        var manager = new Employee { Role = Employee.RoleManager, IsActive = true, KeycloakUserId = "manager-b" };
        using (var db = f.Store.LightweightSession(f.Tenant)) { db.Store(admin, manager); await db.SaveChangesAsync(); }

        var sender = new StaffAlerts(f.Store, f.Context, new PushOutbox(), TimeProvider.System, NullLogger<StaffAlerts>.Instance);
        await sender.SendAsync(OfficeAlerts.BookingNew, "booking-1", "RSS-2026-000042: Home cleaning, 15 Dec 12:00, Matti Virtanen.");
        await sender.SendAsync(OfficeAlerts.PartnerKeyRequest, "key-1", "Key pickup at Apartment, 1 Dec.");

        using var q = f.Store.QuerySession(f.Tenant);
        var booking = Assert.Single(await q.Query<StaffInboxItem>().Where(i => i.Kind == OfficeAlerts.BookingNew).ToListAsync());
        Assert.Equal(admin.Id, booking.EmployeeId);
        Assert.Equal("A customer booked a cleaning. RSS-2026-000042: Home cleaning, 15 Dec 12:00, Matti Virtanen.", booking.Body);
        var keys = await q.Query<StaffInboxItem>().Where(i => i.Kind == OfficeAlerts.PartnerKeyRequest).ToListAsync();
        Assert.Equal(new[] { admin.Id, manager.Id }.Order(), keys.Select(i => i.EmployeeId).Order());
        Assert.Equal("/manager/work-queue/", keys.Single(i => i.EmployeeId == manager.Id).Link);

        var broken = new Mock<IPushOutbox>();
        broken.Setup(x => x.StageStaffAlertAsync(It.IsAny<IDocumentSession>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<DateTimeOffset>(), It.IsAny<CancellationToken>(), It.IsAny<string?>(), It.IsAny<Guid?>()))
            .ThrowsAsync(new InvalidOperationException("database unavailable"));
        await new StaffAlerts(f.Store, f.Context, broken.Object, TimeProvider.System, NullLogger<StaffAlerts>.Instance).SendAsync(OfficeAlerts.BookingNew, "booking-2", null);
    }

    [QualityCycleDatabaseFact]
    public async Task An_accepted_visit_offer_tells_the_office_who_accepted_which_visit_but_not_the_cleaner()
    {
        using var f = await BranchFixture.Create();
        using (var session = f.Session())
            await Visits(f, session).Add(new(f.Branch.Id, BranchFixture.Day, BranchFixture.Day, "08:00", "10:00", null, f.Cleaner.Id, false), default);
        PartnerCleanerOfferDto offer;
        using (var session = f.Session()) offer = Assert.Single(await Visits(f, session).Offers(f.Cleaner.Id, default));
        using (var session = f.Session()) Assert.NotNull(await Visits(f, session).Accept(f.Cleaner.Id, offer.Id, offer.Version, default));

        using var q = f.Store.QuerySession(f.Tenant);
        var alert = Assert.Single(await q.Query<StaffInboxItem>().Where(i => i.Kind == OfficeAlerts.VisitOfferAccepted).ToListAsync());
        Assert.Equal(f.Admin.Id, alert.EmployeeId);
        Assert.Equal("An employee accepted a visit offer. First Employee accepted. Visit: Apartment, 10 Nov 08:00.", alert.Body);
    }

    [QualityCycleDatabaseFact]
    public async Task A_partner_change_request_is_announced_with_the_property_and_the_message()
    {
        using var f = await BranchFixture.Create();
        using (var session = f.Session())
        {
            var service = new PartnerService(new PartnerStore(session), new ShiftWorkReservation(BranchFixture.Config(), session), new ShiftRepository(session),
                f.Profiles.Object, BranchFixture.Context(session.TenantId), new PushOutbox());
            await service.Change(f.Partner.Id, f.Branch.Id, true, new PartnerMessage("Please clean the balcony too."), default);
        }
        using var q = f.Store.QuerySession(f.Tenant);
        var alert = Assert.Single(await q.Query<StaffInboxItem>().Where(i => i.Kind == OfficeAlerts.PartnerChangeRequested).ToListAsync());
        Assert.Equal(f.Admin.Id, alert.EmployeeId);
        Assert.Equal("A partner asked for a change. Answer it in the Work queue. Apartment: \"Please clean the balcony too.\"", alert.Body);
    }

    [QualityCycleDatabaseFact]
    public async Task A_partner_key_request_is_announced_with_the_property_and_the_day()
    {
        using var f = await BranchFixture.Create();
        var sent = new List<(string Kind, string? Detail)>();
        var alerts = new Mock<IStaffAlerts>();
        alerts.Setup(x => x.SendAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .Callback((string kind, string _, string? detail, CancellationToken _) => sent.Add((kind, detail))).Returns(Task.CompletedTask);
        using (var session = f.Session())
        {
            var service = new PartnerKeyRequestService(new PartnerStore(session), new ShiftWorkReservation(BranchFixture.Config(), session), f.Profiles.Object,
                BranchFixture.Context(session.TenantId), Mock.Of<IKeyRequestFileStore>(), Mock.Of<IUploadContentValidator>(),
                new Clock(new DateTimeOffset(2026, 11, 2, 10, 0, 0, TimeSpan.Zero)), alerts.Object);
            await service.Create(f.Partner.Id, new(Guid.NewGuid(), f.Branch.Id, "Pickup", BranchFixture.Day), default);
        }
        Assert.Equal((OfficeAlerts.PartnerKeyRequest, (string?)"Key pickup at Apartment, 10 Nov."), Assert.Single(sent));
    }

    private sealed class Clock(DateTimeOffset now) : TimeProvider { public override DateTimeOffset GetUtcNow() => now; }

    private static BranchVisitService Visits(BranchFixture f, ITenantSession session) => new(new PartnerStore(session), new ShiftWorkReservation(BranchFixture.Config(), session),
        new ShiftRepository(session), f.Profiles.Object, BranchFixture.Context(session.TenantId), new PushOutbox());
}
