import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "../../test/render";
import * as endpoints from "../../api/endpoints";
import { EditPaymentForm } from "./EditPaymentForm";

/** October paid on the 5th, 200 DH, for a student whose price is 250 DH. */
const entry = {
  cycle_number: 1, expected_due_date: "2026-10-05", paid_date: "2026-10-05", days_late: 0,
  amount: "200.00", cumulative_drift: 0, suspended: false, waived: false,
};

const onSuccess = vi.fn();

beforeEach(() => {
  onSuccess.mockReset();
  vi.spyOn(endpoints, "updatePayment").mockResolvedValue({ student_id: 13, cycle_number: 1, amount: "200.00" } as never);
});

function renderForm(monthlyPrice = "250.00") {
  renderWithProviders(
    <EditPaymentForm studentId={13} entry={entry} monthlyPrice={monthlyPrice} onSuccess={onSuccess} onCancel={vi.fn()} />,
  );
}

const amountField = () => screen.getByRole("textbox", { name: /amount/i });
const save = () => screen.getByRole("button", { name: "Save" });

async function retype(text: string) {
  await userEvent.clear(amountField());
  await userEvent.type(amountField(), text);
}

describe("EditPaymentForm", () => {
  it("starts on the amount recorded, with nothing to save until something changes", () => {
    renderForm();
    expect(amountField()).toHaveValue("200");
    expect(save()).toBeDisabled();
  });

  it("sends a corrected amount as the original decimal string, a comma turned into a point", async () => {
    renderForm();
    await retype("199,5");
    await userEvent.click(save());
    await waitFor(() => expect(endpoints.updatePayment).toHaveBeenCalledWith(13, 1, { amount: "199.5" }));
    expect(onSuccess).toHaveBeenCalled();
  });

  it("sends only what changed: a date fix never re-checks an amount nobody touched", async () => {
    // A payment made before a price cut is above today's price, and that is not an error.
    renderForm("150.00");
    const date = screen.getByLabelText(/paid date/i);
    await userEvent.clear(date);
    await userEvent.type(date, "2026-10-06");
    await userEvent.click(save());
    await waitFor(() => expect(endpoints.updatePayment).toHaveBeenCalledWith(13, 1, { paid_date: "2026-10-06" }));
  });

  it("refuses more than the monthly price before sending anything", async () => {
    renderForm();
    await retype("300");
    await userEvent.click(save());
    expect(await screen.findByText(/more than this student's monthly price/i)).toBeInTheDocument();
    expect(endpoints.updatePayment).not.toHaveBeenCalled();
  });

  it("refuses text that is not a plain number, even one Number() reads", async () => {
    renderForm();
    await retype("1e2");
    await userEvent.click(save());
    expect(await screen.findByText(/enter an amount greater than 0/i)).toBeInTheDocument();
    expect(endpoints.updatePayment).not.toHaveBeenCalled();
  });

  it("refuses a thousands comma, which the server would take as a tiny amount", async () => {
    // "1,200" becomes "1.200", which the server reads as 1.20 DH.
    renderForm("2000.00");
    await retype("1,200");
    await userEvent.click(save());
    expect(await screen.findByText(/at most two digits/i)).toBeInTheDocument();
    expect(endpoints.updatePayment).not.toHaveBeenCalled();
  });

  it("refuses an emptied amount", async () => {
    renderForm();
    await userEvent.clear(amountField());
    await userEvent.click(save());
    expect(await screen.findByText(/enter an amount greater than 0/i)).toBeInTheDocument();
    expect(endpoints.updatePayment).not.toHaveBeenCalled();
  });
});
