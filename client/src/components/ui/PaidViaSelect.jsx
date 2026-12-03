import { PAYMENT_CHANNELS } from "../../utils/paymentChannels";

// Cashier filter: the payment mode read from the receipt. The last two
// options only match older records (cash recorded at the cashier, receipts
// from before the payment mode was recorded).
const PaidViaSelect = ({ value = "", onChange, className = "" }) => (
  <label className={`block ${className}`}>
    <span className="mb-1 block text-xs font-semibold text-gray-500">Paid via</span>
    <select
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="min-h-11 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm font-semibold text-gray-700 focus:border-sti-blue focus:outline-none focus:ring-2 focus:ring-sti-blue/20"
    >
      <option value="">All payment modes</option>
      {PAYMENT_CHANNELS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
      <option value="direct">Cash at cashier (older records)</option>
      <option value="unspecified">Not detected / older receipts</option>
    </select>
  </label>
);

export default PaidViaSelect;
