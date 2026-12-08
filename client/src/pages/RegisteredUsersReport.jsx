import { useEffect, useState } from "react";
import { getAllUsers, getUserSummary } from "../api/userManagementApi";
import DataTable from "../components/ui/DataTable";
import Pagination from "../components/ui/Pagination";
import EmptyState from "../components/ui/EmptyState";
import Skeleton from "../components/ui/Skeleton";
import StatCard from "../components/ui/StatCard";
import usePaginated from "../hooks/usePaginated";
import { formatCreatedPH } from "../utils/userPresentation";
import { IconUsers, IconCheckCircle, IconClock, IconUserPlus } from "../components/icons/Icons";
import PdfButton from "../components/ui/PdfButton";
import { downloadReportPdf, fetchAllRows, pdfDate } from "../utils/pdfReport";

const ROLES = ["All", "student", "cashier", "teacher", "super_admin", "admin"];
const roleText = (role) => (role === "teacher" ? "Faculty"
  : String(role).split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" "));

const CARD = "rounded-xl border border-gray-100 bg-white p-5 shadow-[0_2px_10px_rgba(0,0,0,0.04)]";
// Month buckets are counted in Philippine time on the server, so label them the same way.
const monthKey = (date) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Manila", year: "numeric", month: "2-digit",
}).format(date);
const monthLabel = (key) => new Date(`${key}-15T12:00:00+08:00`)
  .toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short" });
const lastMonths = (count) => {
  const [year, month] = monthKey(new Date()).split("-").map(Number);
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1 - (count - 1 - index), 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  });
};

/** Visual overview above the user table: totals, role mix, and new registrations. */
const UsersOverview = () => {
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getUserSummary().then((data) => { if (active) setSummary(data); })
      .catch(() => { if (active) setError("Could not load the user overview."); });
    return () => { active = false; };
  }, []);

  if (error) return <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!summary) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-28 rounded-xl" />)}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-64 rounded-xl" /><Skeleton className="h-64 rounded-xl" />
        </div>
      </div>
    );
  }

  const byRole = summary.byRole || {};
  const roleRows = ["student", "teacher", "cashier", "admin", "super_admin"]
    .map((role) => ({ role, count: byRole[role] || 0 }))
    .filter((row) => row.count > 0 || row.role === "student");
  const roleMax = Math.max(1, ...roleRows.map((row) => row.count));

  const counts = new Map((summary.registrations || []).map((row) => [row.month, row.count]));
  const months = lastMonths(6).map((month) => ({ month, count: counts.get(month) || 0 }));
  const monthMax = Math.max(1, ...months.map((row) => row.count));
  const recentTotal = months.reduce((total, row) => total + row.count, 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total users" value={summary.totalUsers} valueClassName="text-sti-blue" variant="icon"
          icon={IconUsers} iconClassName="bg-blue-50 text-sti-blue" subLabel="All accounts" subLabelClassName="bg-blue-50 text-sti-blue" />
        <StatCard label="Students" value={byRole.student || 0} valueClassName="text-sti-blue" variant="icon"
          icon={IconUserPlus} iconClassName="bg-sti-gold/10 text-sti-blue"
          subLabel={`${summary.activeStudents || 0} active`} subLabelClassName="bg-sti-gold/10 text-sti-blue" />
        <StatCard label="Pending verification" value={summary.pendingStudents || 0}
          valueClassName={summary.pendingStudents ? "text-amber-600" : "text-gray-800"} variant="icon"
          icon={IconClock} iconClassName="bg-amber-50 text-amber-600" subLabel="Needs review" subLabelClassName="bg-amber-50 text-amber-600" />
        <StatCard label="New in 6 months" value={recentTotal} valueClassName="text-green-600" variant="icon"
          icon={IconCheckCircle} iconClassName="bg-green-50 text-green-600" subLabel="Registrations" subLabelClassName="bg-green-50 text-green-600" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={CARD}>
          <h3 className="text-sm font-bold text-gray-800">Users by role</h3>
          <p className="mb-4 text-xs text-gray-500">Share of all {summary.totalUsers} accounts</p>
          <ul className="space-y-3">
            {roleRows.map((row) => {
              const share = summary.totalUsers > 0 ? (row.count / summary.totalUsers) * 100 : 0;
              return (
                <li key={row.role}>
                  <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-semibold text-gray-700">{roleText(row.role)}</span>
                    <span className="tabular-nums text-gray-500">
                      <strong className="text-gray-900">{row.count}</strong> · {Math.round(share * 10) / 10}%
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
                    <div className="h-full rounded-full bg-sti-blue transition-[width] duration-700 ease-out motion-reduce:transition-none"
                      style={{ width: `${(row.count / roleMax) * 100}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        <section className={CARD}>
          <h3 className="text-sm font-bold text-gray-800">New registrations</h3>
          <p className="mb-4 text-xs text-gray-500">Accounts created in the last 6 months</p>
          <div className="flex h-40 items-end gap-2 sm:gap-3" role="img"
            aria-label={`New registrations per month: ${months.map((row) => `${monthLabel(row.month)} ${row.count}`).join(", ")}.`}>
            {months.map((row) => (
              <div key={row.month} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end">
                <span className="mb-1 text-[11px] font-bold text-gray-700">{row.count}</span>
                <div className="flex w-full flex-1 items-end">
                  <div className="w-full rounded-t-md bg-sti-blue transition-[height] duration-700 ease-out motion-reduce:transition-none"
                    style={{ height: `${(row.count / monthMax) * 100}%` }} />
                </div>
                <span className="mt-2 text-[11px] font-semibold text-gray-500">{monthLabel(row.month)}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};

export default function RegisteredUsersReport() {
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("All");

  const {
    rows: users,
    meta,
    loading,
    fetching,
    error,
    filters,
    setFilter,
    setPage,
    setLimit,
    sort,
    order,
    toggleSort,
  } = usePaginated(
    ({ search: searchTerm, role: roleFilter, ...params }) =>
      getAllUsers({
        ...params,
        ...(searchTerm ? { search: searchTerm } : {}),
        ...(roleFilter ? { role: roleFilter } : {}),
      }),
    { initialLimit: 50, initialFilters: { search: "", role: "" }, initialSort: "name", initialOrder: "asc" }
  );

  useEffect(() => {
    const timer = setTimeout(() => setFilter("search", search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search, setFilter]);

  const columns = [
    {
      key: "name",
      header: "Full Name",
      priority: "primary",
      render: (user) => <p className="text-sm font-semibold text-gray-800">{user.name}</p>,
    },
    {
      key: "studentId",
      header: "Student / Employee ID",
      priority: "meta",
      render: (user) => user.studentId || "—",
    },
    { key: "role", header: "User Role", priority: "meta", render: (user) => roleText(user.role) },
    {
      key: "createdAt",
      header: "Date Created",
      priority: "meta",
      render: (user) => (user.createdAt
        ? new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium" }).format(new Date(user.createdAt))
        : "Unknown"),
    },
    {
      key: "createdTime",
      header: "Time Created",
      priority: "meta",
      render: (user) => (user.createdAt
        ? new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", timeStyle: "short" }).format(new Date(user.createdAt))
        : "—"),
    },
  ];

  return (
    <div>
      <h2 className="text-xl font-bold text-gray-800">Registered Users Report</h2>
      <p className="mt-1 text-sm text-gray-500">
        Total registered users: <strong>{loading ? "…" : meta.total}</strong>
      </p>

      <div className="mt-5">
        <UsersOverview />
      </div>

      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <label className="sr-only" htmlFor="report-search">Search users</label>
        <input
          id="report-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search users"
          className="min-h-11 flex-1 rounded-lg border border-gray-200 px-3"
        />
        <label className="sr-only" htmlFor="report-role">Filter role</label>
        <select
          id="report-role"
          value={role}
          onChange={(e) => {
            setRole(e.target.value);
            setFilter("role", e.target.value === "All" ? "" : e.target.value);
          }}
          className="min-h-11 rounded-lg border border-gray-200 px-3"
        >
          {ROLES.map((value) => <option key={value} value={value}>{roleText(value)}</option>)}
        </select>
        <button
          type="button"
          onClick={() => toggleSort("name")}
          className="min-h-11 rounded-lg border border-gray-200 bg-white px-3 text-sm font-semibold text-gray-700"
        >
          Name {sort === "name" && order === "desc" ? "Z–A" : "A–Z"}
        </button>
        <button
          type="button"
          onClick={() => toggleSort("createdAt", "desc")}
          className="min-h-11 rounded-lg border border-gray-200 bg-white px-3 text-sm font-semibold text-gray-700"
        >
          Date {sort === "createdAt" && order === "asc" ? "oldest" : "newest"}
        </button>
        <PdfButton onExport={async () => {
          const rows = await fetchAllRows(getAllUsers, { ...(filters.search ? { search: filters.search } : {}),
            ...(filters.role ? { role: filters.role } : {}), ...(sort ? { sort, order } : {}) });
          await downloadReportPdf({
            title: "Registered Users Report",
            fileName: "registered-users",
            details: [`Role: ${filters.role ? roleText(filters.role) : "All"}`, filters.search ? `Search: "${filters.search}"` : ""],
            columns: [
              { header: "Full Name", value: (user) => user.name },
              { header: "Student / Employee ID", value: (user) => user.studentId },
              { header: "Email", value: (user) => user.email },
              { header: "User Role", value: (user) => roleText(user.role) },
              { header: "Date & Time Created", value: (user) => pdfDate(user.createdAt, true) },
            ],
            rows,
          });
        }} />
      </div>

      <p className="mt-3 text-xs text-gray-500">
        Showing {users.length} of {meta.total} users
        {filters.search ? ` matching “${filters.search}”` : ""}.
      </p>

      <DataTable
        columns={columns}
        rows={users}
        loading={loading}
        fetching={fetching}
        skeletonRows={5}
        className="mt-3"
        empty={
          <EmptyState
            icon={IconUsers}
            title="No users found"
            description="No users match your filters."
          />
        }
      />

      <Pagination
        meta={meta}
        onPageChange={setPage}
        onLimitChange={setLimit}
        limitOptions={[25, 50, 100]}
        fetching={fetching}
      />

      <p className="mt-3 text-xs text-gray-500">Generated {formatCreatedPH(new Date())}</p>
    </div>
  );
}
