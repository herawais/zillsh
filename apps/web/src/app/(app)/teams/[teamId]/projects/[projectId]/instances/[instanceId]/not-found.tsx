export default function InstanceNotFound() {
  return (
    <div className="space-y-2">
      <h1 className="text-2xl font-semibold tracking-tight">Not found</h1>
      <p className="text-muted-foreground">
        This instance does not exist in this project. It may have been removed.
      </p>
    </div>
  );
}
