import { Fragment } from "react";
import type { Customer } from "@/domain/types";
import "./order-customer-details.css";

const rows: [keyof Customer, string][] = [
  ["name", "Name"],
  ["phone", "Phone"],
  ["email", "Email"],
  ["organization", "Church / organization"],
  ["address", "Address"],
  ["city", "City / province"],
  ["notes", "Customer notes"],
];

// Renders what the server projected for this role, so the contact fields a
// role may not see stay out without a second permission check here.
export function OrderCustomerDetails({
  customer,
  empty,
}: {
  customer?: Partial<Customer> | null;
  empty: string;
}) {
  const present = rows.filter(([field]) => customer?.[field]?.trim());
  if (!present.length) return <p>{empty}</p>;
  return (
    <dl className="order-customer-details">
      {present.map(([field, label]) => (
        <Fragment key={field}>
          <dt>{label}</dt>
          <dd>{customer?.[field]}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
