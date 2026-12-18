export default function Pagination({ page, pageSize, total, label, onChange }) {
  const pages = Math.max(Math.ceil(total / pageSize), 1);
  const first = total ? (page - 1) * pageSize + 1 : 0;
  return (
    <div className="pagination">
      <span>Showing <b>{first}–{Math.min(page * pageSize, total)}</b> of <b>{total}</b> {label}</span>
      <div>
        <button disabled={page <= 1} onClick={() => onChange(page - 1)}>← Previous</button>
        <span>Page {page} of {pages}</span>
        <button disabled={page >= pages} onClick={() => onChange(page + 1)}>Next →</button>
      </div>
    </div>
  );
}
