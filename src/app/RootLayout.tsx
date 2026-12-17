import { Outlet } from "react-router-dom";
import { CloseProblemDialog } from "../shared/components/CloseProblemDialog";
import { FeedbackHost } from "../shared/components/feedback/FeedbackHost";

export function RootLayout() {
  return (
    <>
      <Outlet />
      <FeedbackHost />
      <CloseProblemDialog />
    </>
  );
}
