// Agent name with an initials avatar.
export default function Agent({ name }) {
  const initials = name.split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase();
  return (
    <span className="agent">
      <span className="avatar" aria-hidden="true">{initials}</span>
      {name}
    </span>
  );
}
