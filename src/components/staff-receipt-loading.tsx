import brand from "@/domain/brand.json";
import { SkeletonText } from "./ui/loading";

const columns = ["Book / item", "Qty", "Unit price", "Amount"];

export function StaffReceiptSkeleton() {
  return (
    <article className="sales-receipt">
      <header className="sales-receipt-header">
        <div className="sales-receipt-business">
          <div className="sales-receipt-logo ui-skeleton" />
          <h2>
            <SkeletonText>{brand.name.en}</SkeletonText>
          </h2>
          <p>
            <SkeletonText>{brand.site.copy.locationSummary}</SkeletonText>
          </p>
          <p>
            <SkeletonText>{brand.site.copy.examplePhone}</SkeletonText>
          </p>
        </div>
        <div className="sales-receipt-reference">
          <h1>
            <SkeletonText>Sales receipt</SkeletonText>
          </h1>
          <p className="receipt-reference">
            <SkeletonText>ORDER-0000</SkeletonText>
          </p>
          <p>
            <SkeletonText>19 Nov 2026, 12:00</SkeletonText>
          </p>
          <strong>
            <SkeletonText>Paid</SkeletonText>
          </strong>
        </div>
      </header>
      <section className="sales-receipt-customer">
        <h3>
          <SkeletonText>Customer</SkeletonText>
        </h3>
        <p>
          <SkeletonText>Shop customer</SkeletonText>
        </p>
        <p>
          <SkeletonText>{brand.site.copy.examplePhone}</SkeletonText>
        </p>
      </section>
      <table className="sales-receipt-table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column}>
                <SkeletonText>{column}</SkeletonText>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {["The story of a book", "A guide for readers"].map((title) => (
            <tr key={title}>
              <td>
                <strong>
                  <SkeletonText>{title}</SkeletonText>
                </strong>
                <span className="sales-receipt-sku">
                  <SkeletonText>BOOK-KM</SkeletonText>
                </span>
              </td>
              <td>
                <SkeletonText>1</SkeletonText>
              </td>
              <td>
                <SkeletonText>$10.00</SkeletonText>
              </td>
              <td>
                <SkeletonText>$10.00</SkeletonText>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <section className="sales-receipt-bottom">
        <div className="sales-receipt-payment">
          <h3>
            <SkeletonText>Payment method</SkeletonText>
          </h3>
          <p>
            <SkeletonText>ABA PayWay</SkeletonText>
          </p>
        </div>
        <dl className="sales-receipt-totals">
          {["Subtotal", "Total (USD)", "Balance due (USD)"].map((label) => (
            <div
              className={
                label === "Total (USD)" ? "sales-receipt-total" : undefined
              }
              key={label}
            >
              <dt>
                <SkeletonText>{label}</SkeletonText>
              </dt>
              <dd>
                <SkeletonText>$20.00</SkeletonText>
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </article>
  );
}
