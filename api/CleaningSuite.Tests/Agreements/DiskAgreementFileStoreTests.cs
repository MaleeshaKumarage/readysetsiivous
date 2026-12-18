using CleaningSuite.Infrastructure.Agreements;
using Xunit;

namespace CleaningSuite.Tests.Agreements;

public class DiskAgreementFileStoreTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "agreement-store-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
    }

    [Fact]
    public async Task SaveOriginal_WritesUnderTheTenantAgreementFolder()
    {
        var store = new DiskAgreementFileStore(_root);
        var agreementId = Guid.NewGuid();

        var path = await store.SaveOriginalAsync("acme-cleaning", agreementId, new MemoryStream([1, 2, 3]));

        var expected = Path.Combine(Path.GetFullPath(_root), "agreements", "acme-cleaning", agreementId.ToString("N"));
        Assert.StartsWith(expected + Path.DirectorySeparatorChar, path);
        Assert.Equal([1, 2, 3], await File.ReadAllBytesAsync(path));
    }

    [Theory]
    [InlineData("..")]
    [InlineData("../other-tenant")]
    [InlineData("..\\other-tenant")]
    [InlineData("acme/../../etc")]
    [InlineData("/etc")]
    [InlineData("")]
    [InlineData("acme cleaning")]
    [InlineData("---")]
    public async Task UnsafeTenantId_IsRefusedAndCreatesNothing(string tenantId)
    {
        var store = new DiskAgreementFileStore(_root);

        await Assert.ThrowsAsync<ArgumentException>(() =>
            store.SaveOriginalAsync(tenantId, Guid.NewGuid(), new MemoryStream([1])));
        await Assert.ThrowsAsync<ArgumentException>(() =>
            store.SaveSignatureAsync(tenantId, Guid.NewGuid(), Guid.NewGuid(), [1]));
        await Assert.ThrowsAsync<ArgumentException>(() =>
            store.SaveSignedAsync(tenantId, Guid.NewGuid(), new MemoryStream([1])));
        await Assert.ThrowsAsync<ArgumentException>(() =>
            store.DeleteArtifactAsync(tenantId, Guid.NewGuid(), Path.Combine(_root, "x.pdf")));

        // Nothing was created outside, or even inside, the agreements folder.
        Assert.False(Directory.Exists(Path.Combine(_root, "agreements")) &&
                     Directory.EnumerateFileSystemEntries(Path.Combine(_root, "agreements")).Any());
        Assert.False(Directory.Exists(Path.Combine(_root, "other-tenant")));
    }
}
