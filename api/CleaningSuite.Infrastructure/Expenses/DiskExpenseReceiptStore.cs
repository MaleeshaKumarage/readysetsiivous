using CleaningSuite.Application.Expenses;
using CleaningSuite.Application.Tenants;
using CleaningSuite.Domain.Expenses;
using CleaningSuite.Infrastructure.Uploads;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace CleaningSuite.Infrastructure.Expenses;

/// <summary>Stores expense receipts on disk, partitioned by tenant and expense. Files are never served directly.</summary>
public sealed class DiskExpenseReceiptStore(IConfiguration config, ITenantContext tenant, ILogger<DiskExpenseReceiptStore> logger) : IExpenseReceiptStore
{
    private string PathFor(Guid expenseId, ExpenseReceipt receipt)
    {
        if (receipt.Extension is not (".jpg" or ".png" or ".webp" or ".pdf")) throw new ExpenseConflictException("Unsupported stored receipt format.");
        return Path.Combine(TenantUploadPath.Root(config), "expenses", TenantUploadPath.Partition(tenant.TenantId),
            expenseId.ToString("N"), receipt.Id.ToString("N") + receipt.Extension);
    }

    public async Task SaveAsync(Guid expenseId, ExpenseReceipt receipt, byte[] content, CancellationToken ct)
    {
        var path = PathFor(expenseId, receipt);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        // Written beside the final file and renamed into place, so a failed write never leaves a truncated receipt.
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            await using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                await stream.WriteAsync(content, ct);
            File.Move(temp, path, overwrite: true);
        }
        catch
        {
            try { File.Delete(temp); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { logger.LogWarning(e, "Could not remove temporary receipt {File}", temp); }
            throw;
        }
    }

    public async Task<byte[]?> ReadAsync(Guid expenseId, ExpenseReceipt receipt, CancellationToken ct)
    {
        try { return await File.ReadAllBytesAsync(PathFor(expenseId, receipt), ct); }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    public Task DeleteAsync(Guid expenseId, ExpenseReceipt receipt)
    {
        try { File.Delete(PathFor(expenseId, receipt)); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            logger.LogError(e, "Receipt cleanup failed for {ExpenseId}/{ReceiptId}", expenseId, receipt.Id);
        }
        return Task.CompletedTask;
    }
}
