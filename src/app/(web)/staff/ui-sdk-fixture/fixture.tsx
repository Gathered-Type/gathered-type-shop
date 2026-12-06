"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  StaffDialog,
  StaffDialogScope,
  useStaffConfirmation,
  useStaffConfirmationDialog,
} from "@/components/staff-dialog";
import { LoadingWait } from "@/components/ui/loading";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { DateField } from "@/components/ui/date-field";
import * as Menu from "@/components/ui/dropdown-menu";
import * as Popover from "@/components/ui/popover";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxItem,
  ComboboxList,
  ComboboxStatus,
} from "@/components/ui/combobox";
import { EmptyState } from "@/components/ui/empty-state";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import {
  InputGroup,
  InputGroupInput,
  InputGroupAddon,
} from "@/components/ui/input-group";
import { Input } from "@/components/ui/input";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { StatusMessage } from "@/components/ui/status-message";
import { TableRegion } from "@/components/ui/table-region";
import { Textarea } from "@/components/ui/textarea";
import "./fixture.css";

const longLabel =
  "A long bilingual option that wraps on a phone · ចំណងជើងសៀវភៅវែងជាភាសាខ្មែរ";
const books = [
  { id: "1", code: "123456", name: "Alpha book", available: true },
  { id: "2", code: "234567", name: "Bravo book", available: true },
  { id: "3", code: "345678", name: "ចំណងជើងសៀវភៅ", available: true },
  { id: "4", code: "456789", name: "Unavailable book", available: false },
];
type Book = (typeof books)[number];
const customers: Book[] = [
  { id: "contact-1", code: "", name: "Sample Reader", available: true },
  { id: "contact-2", code: "", name: "អ្នកអានគំរូ", available: true },
];

function AsyncLookup({ customer = false }: { customer?: boolean }) {
  const choices = customer ? customers : books;
  const id = useId();
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Book[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const sequence = useRef(0);

  useEffect(() => {
    const request = ++sequence.current;
    const needle = query.trim().toLowerCase();
    setRows([]);
    setLoading(needle.length >= 2);
    if (needle.length < 2) return;
    // The older request deliberately finishes last so the fixture tests stale results.
    const timer = window.setTimeout(
      () => {
        if (request !== sequence.current) return;
        setRows(
          choices.filter(
            ({ name, code }) =>
              name.toLowerCase().includes(needle) || code.startsWith(needle),
          ),
        );
        setLoading(false);
      },
      needle === "al" ? 450 : 70,
    );
    return () => {
      sequence.current++;
      // Allow a replaced request to finish and exercise the sequence check.
      if (!open) window.clearTimeout(timer);
    };
  }, [query, open, choices]);

  function choose(book: Book) {
    if (!book.available) return;
    setChosen((past) => [...past, book.name]);
    setQuery(customer ? book.name : "");
    setOpen(false);
  }

  return (
    <div>
      <label htmlFor={id}>
        {customer ? "Customer name" : "Find or scan a book"}
      </label>
      <Combobox<Book>
        items={rows}
        inputValue={query}
        open={open && !!query}
        itemToStringLabel={(item) => item.name}
        isItemEqualToValue={(a, b) => a.id === b.id}
        onOpenChange={setOpen}
        onInputValueChange={(next) => {
          setQuery(next);
          setOpen(true);
        }}
        onValueChange={(book) => {
          if (book) choose(book);
        }}
      >
        <ComboboxInput
          id={id}
          aria-describedby={`${id}-hint`}
          autoComplete="off"
          suggestionsLabel={
            customer ? "Show customer suggestions" : "Show matching books"
          }
          placeholder={customer ? "Customer name" : "English, Khmer or barcode"}
          onKeyDown={(event) => {
            if (customer || event.key !== "Enter") return;
            if (event.nativeEvent.isComposing) {
              event.preventDefault();

              return;
            }
            const exact = books.find((book) => book.code === query);
            if (exact) {
              event.preventDefault();

              choose(exact);
            } else if (!rows.length) event.preventDefault();
          }}
        />
        <ComboboxContent>
          {!rows.length ? (
            <ComboboxStatus className="customer-lookup-status">
              {loading ? (
                <LoadingWait
                  label={customer ? "Searching customers…" : "Searching books…"}
                  announce={false}
                />
              ) : query.length < 2 ? (
                "Type at least 2 characters."
              ) : customer ? (
                "No matching customer. Keep this name."
              ) : (
                "No matching books."
              )}
            </ComboboxStatus>
          ) : null}
          <ComboboxList>
            {(book: Book) => (
              <ComboboxItem
                key={book.id}
                value={book}
                disabled={!book.available}
              >
                {book.name}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      <p id={`${id}-hint`} className="customer-lookup-hint">
        {customer
          ? "Choose a customer or keep the entered name."
          : "Enter a title or barcode."}
      </p>
      <output aria-label={customer ? "Chosen customer" : "Added books"}>
        {chosen.join(", ")}
      </output>
    </div>
  );
}

function Fields({
  nested = false,
  km = false,
}: {
  nested?: boolean;
  km?: boolean;
}) {
  const id = useId();
  const [date, setDate] = useState("2026-11-18");
  const [payload, setPayload] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(
      event.currentTarget,
      (event.nativeEvent as SubmitEvent).submitter,
    );
    setPayload(JSON.stringify([...data]));
  }

  return (
    <form onSubmit={submit}>
      <label htmlFor={id}>{km ? "ជម្រើស" : "Pick a book"}</label>
      <SelectField
        id={id}
        aria-label={km ? "ជម្រើស" : "Pick a book"}
        name="book"
        required
        defaultValue=""
      >
        <option value="">Choose a book</option>
        <option value="alpha">Alpha</option>
        <option value="long">{longLabel}</option>
        <option value="bravo">Bravo</option>
        <option value="disabled" disabled>
          Disabled
        </option>
      </SelectField>
      <SelectField
        aria-label="Optional selection"
        name="optional"
        defaultValue=""
      >
        <option value="">Any</option>
        <option value="one">One</option>
      </SelectField>
      {nested ? (
        <>
          <DateField label="Business date" value={date} onChange={setDate} />
          <input type="hidden" name="day" value={date} />
          <AsyncLookup />
        </>
      ) : null}
      <Input aria-label="Reference" name="reference" defaultValue="សៀវភៅ" />
      <Button name="submit" value="save">
        Submit
      </Button>
      <output aria-label="Form data">{payload}</output>
    </form>
  );
}

function Controls({ km }: { km: boolean }) {
  const confirmation = useStaffConfirmationDialog();
  const [dialog, setDialog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState("");
  const id = useId();
  return (
    <section className="sdk-fixture-column" lang={km ? "km" : "en"}>
      <div className="sdk-fixture-rest">
        <Button asChild>
          <Link href={`#${id}`}>Composed link</Link>
        </Button>
        <Button disabled>Disabled action</Button>
        <Button pending pendingLabel="Saving…">
          Save sample
        </Button>
      </div>
      <Fields km={km} />
      <AsyncLookup />
      <Menu.DropdownMenu>
        <Menu.DropdownMenuTrigger asChild>
          <Button type="button">Actions</Button>
        </Menu.DropdownMenuTrigger>
        <Menu.DropdownMenuContent collisionPadding={12}>
          <Menu.DropdownMenuItem onSelect={() => setChoice("Alpha")}>
            Alpha
          </Menu.DropdownMenuItem>
          <Menu.DropdownMenuItem onSelect={() => setChoice("Bravo")}>
            Bravo
          </Menu.DropdownMenuItem>
          <Menu.DropdownMenuItem disabled>Disabled item</Menu.DropdownMenuItem>
          <Menu.DropdownMenuItem asChild>
            <Link href={`#${id}`} aria-current="page">
              Current book
            </Link>
          </Menu.DropdownMenuItem>
        </Menu.DropdownMenuContent>
      </Menu.DropdownMenu>
      <output aria-label="Menu selection">{choice}</output>
      <Popover.Popover>
        <Popover.PopoverTrigger asChild>
          <Button>Show details</Button>
        </Popover.PopoverTrigger>
        <Popover.PopoverContent aria-label="Details" collisionPadding={12}>
          <Button type="button">Details action</Button>
          <Popover.PopoverArrow />
        </Popover.PopoverContent>
      </Popover.Popover>
      <AsyncLookup customer />
      <Input aria-label="After details" placeholder="After details" />
      <StaffDialogScope
        className="sdk-fixture-rest"
        confirmation={confirmation}
      >
        <Button type="button" onClick={() => setDialog(true)}>
          Open example dialog
        </Button>
        <ConfirmationExample />
        {dialog ? (
          <StaffDialog
            title="Example dialog"
            className="sdk-fixture-dialog"
            busy={busy}
            onClose={() => setDialog(false)}
          >
            <div className="sdk-fixture-dialog-body" lang={km ? "km" : "en"}>
              <Fields nested km={km} />
              <Button type="button" onClick={() => setBusy(!busy)}>
                {busy ? "Clear busy" : "Set busy"}
              </Button>
            </div>
          </StaffDialog>
        ) : null}
      </StaffDialogScope>
      <Button type="button" id={id}>
        After the controls
      </Button>
    </section>
  );
}

export function ControlGallery() {
  const [ready, setReady] = useState(false);
  const [km, setKm] = useState(false);
  const [boundedDate, setBoundedDate] = useState("");
  useEffect(() => setReady(true), []);
  return (
    <main className="sdk-fixture" id="main" data-fixture-ready={ready}>
      <h1>Control gallery</h1>
      <Button type="button" aria-pressed={km} onClick={() => setKm(!km)}>
        ខ្មែរ
      </Button>
      <Controls km={km} />
      <div lang={km ? "km" : "en"}>
        <DateField
          label="Bounded business date"
          value={boundedDate}
          onChange={setBoundedDate}
          min="2026-11-30"
          max="2026-12-02"
        />
      </div>
      <NativeControls />
    </main>
  );
}

function ConfirmationExample() {
  const confirm = useStaffConfirmation();
  const [result, setResult] = useState("");
  return (
    <>
      <Button
        type="button"
        onClick={async () =>
          setResult(
            (await confirm({
              title: "Discard sample?",
              description: "Discard the unsaved gallery example.",
              action: "Discard",
              destructive: true,
            }))
              ? "Discarded"
              : "Kept",
          )
        }
      >
        Open confirmation
      </Button>
      <output aria-label="Confirmation result">{result}</output>
    </>
  );
}

function NativeControls() {
  const [quantity, setQuantity] = useState(1);
  const [file, setFile] = useState("");
  const [payload, setPayload] = useState("");
  return (
    <section aria-labelledby="gallery-native" className="sdk-fixture-native">
      <h2 id="gallery-native">Native and app controls</h2>
      <Form
        onSubmit={(event) => {
          event.preventDefault();
          setPayload(JSON.stringify([...new FormData(event.currentTarget)]));
        }}
      >
        <FormLabel>
          Search notes
          <InputGroup>
            <InputGroupInput name="search" defaultValue="សៀវភៅ" />
            <InputGroupAddon>⌕</InputGroupAddon>
          </InputGroup>
        </FormLabel>
        <FormLabel>
          Notes
          <Textarea name="notes" required />
        </FormLabel>
        <SelectField aria-label="Disabled selection" name="disabled" disabled>
          <option value="unavailable">Unavailable</option>
        </SelectField>
        <QuantityStepper
          value={quantity}
          onChange={setQuantity}
          min={1}
          max={3}
        />
        <input type="hidden" name="quantity" value={quantity} />
        <Button>Submit notes</Button>
        <output aria-label="Notes form data">{payload}</output>
      </Form>
      <FileDropzone
        aria-label="Sample cover"
        title="Choose a sample cover"
        accept="image/png"
        typeName="a PNG image"
        onFiles={(files) => setFile(files.map(({ name }) => name).join(", "))}
      />
      <StatusMessage tone="info">{file || "No cover selected"}</StatusMessage>
      <TableRegion label="Sample books">
        <table>
          <thead>
            <tr>
              <th>Title</th>
              <th>Quantity</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td lang="km">សៀវភៅ</td>
              <td>{quantity}</td>
            </tr>
          </tbody>
        </table>
      </TableRegion>
      <EmptyState
        title="No saved samples"
        description="Gallery submissions stay on this page."
      />
    </section>
  );
}
