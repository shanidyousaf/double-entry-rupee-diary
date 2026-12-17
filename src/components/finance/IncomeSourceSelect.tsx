import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function IncomeSourceSelect({
  value,
  sources,
  onChange,
  onCreate,
}: {
  value: string;
  sources: readonly string[];
  onChange: (source: string) => void;
  onCreate: (name: string) => string;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  return (
    <div className="space-y-2">
      <label className="block text-xs font-medium text-muted-foreground">
        Income Source
        <select
          aria-label="Income Source"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="mt-1 h-10 w-full rounded-md border border-input bg-card px-2 text-sm text-foreground"
        >
          {sources.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      {!adding ? (
        <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
          Add income source
        </Button>
      ) : (
        <div className="space-y-2">
          <Input
            aria-label="New income source name"
            placeholder="e.g. Rental Income"
            maxLength={80}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError("");
            }}
          />
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                try {
                  onChange(onCreate(name));
                  setName("");
                  setAdding(false);
                  setError("");
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Could not add source.");
                }
              }}
            >
              Save income source
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setAdding(false);
                setError("");
              }}
            >
              Cancel
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
