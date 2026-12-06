import { Button } from "./ui/button";
import { SkeletonDataTable, SkeletonText } from "./ui/loading";

export function ResellerDetailSkeleton({
  manager,
  operator,
}: {
  manager: boolean;
  operator: boolean;
}) {
  return (
    <div className="resellers">
      <header className="resellers-heading">
        <div>
          <h2>
            <SkeletonText>Consignment book shop</SkeletonText>
          </h2>
        </div>
        <div className="resellers-actions">
          {operator ? (
            <Button variant="default">
              <SkeletonText>Deliver books</SkeletonText>
            </Button>
          ) : null}
          {manager ? (
            <>
              <Button>
                <SkeletonText>Record opening balance</SkeletonText>
              </Button>
              <Button>
                <SkeletonText>Edit terms</SkeletonText>
              </Button>
            </>
          ) : null}
        </div>
      </header>
      <section className="staff-card resellers-panel">
        <h3>
          <SkeletonText>Terms and contact</SkeletonText>
        </h3>
        <dl className="resellers-facts">
          {[
            ["Discount", "10%"],
            ["Tax treatment", "No tax"],
            ["Reporting interval", "30 days"],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>
                <SkeletonText>{label}</SkeletonText>
              </dt>
              <dd>
                <SkeletonText>{value}</SkeletonText>
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

const deliveryColumns = [
  ["Book", "The story of a book", "BOOK-KM"],
  ["Copies", "10"],
  ["Retail unit", "$10.00"],
  ["Discount", "10%"],
  ["Net unit", "$9.00"],
  ["Net amount", "$90.00"],
] as const;

export function ResellerDeliverySkeleton({
  operator = true,
}: {
  operator?: boolean;
}) {
  return (
    <div className="resellers">
      <header className="resellers-heading">
        <div>
          <h2>
            <SkeletonText>Consignment delivery note</SkeletonText>
          </h2>
          <p>
            <SkeletonText>DEL-000000 · 19 Nov 2026</SkeletonText>
          </p>
          <p className="muted">
            <SkeletonText>Awaiting signature</SkeletonText>
          </p>
        </div>
        {operator ? (
          <div className="resellers-actions">
            <Button>
              <SkeletonText>Print</SkeletonText>
            </Button>
            <Button>
              <SkeletonText>Download PDF</SkeletonText>
            </Button>
          </div>
        ) : null}
      </header>
      <section className="staff-card resellers-panel">
        <h3>
          <SkeletonText>Received by a reseller</SkeletonText>
        </h3>
        <SkeletonDataTable
          label="Delivery books"
          columns={deliveryColumns}
          className="resellers-note-lines"
          rowHeading
        />
      </section>
      <section className="staff-card resellers-panel">
        <h3>
          <SkeletonText>Receipt and signature</SkeletonText>
        </h3>
        <p>
          <SkeletonText>
            Waiting for the reseller to confirm receipt.
          </SkeletonText>
        </p>
      </section>
    </div>
  );
}
