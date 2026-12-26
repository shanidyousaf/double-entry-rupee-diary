import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface Props {
  open: boolean;
  /** "delete" or "edit": what the user was trying to do. */
  action: "delete" | "edit";
  onConfirm: () => void;
  onCancel: () => void;
}

/** Shown when the database answers ZB001: the entry is in a completed bank reconciliation. */
export function ReconciledConfirmDialog({ open, action, onConfirm, onCancel }: Props) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            This entry is already matched with your bank statement
          </AlertDialogTitle>
          <AlertDialogDescription>
            {action === "delete" ? "Deleting" : "Changing"} it will undo that match, and any matches
            made after it. You can match those statements again later. Do you want to continue?
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            {action === "delete" ? "Delete anyway" : "Save anyway"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
