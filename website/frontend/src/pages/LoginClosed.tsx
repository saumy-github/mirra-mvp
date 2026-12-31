import { Link } from "react-router-dom";
import { GarmentStage } from "@/features/marketing/field/GarmentStage";

/** TEMPORARY: stands in for the login pages until Mirra goes live. See `config/login-open.ts`. */
export default function LoginClosed() {
  return (
    <main className="closing closing--page" id="top" data-ground="blue">
      <GarmentStage start={1} center={0.72} />
      <div className="closing__copy">
        <h1>We’re getting Mirra ready to go live.</h1>
        <p>
          Login isn’t open just yet. Join the waitlist and we’ll contact you by email when it’s your
          turn.
        </p>
        <Link className="button" to="/join">
          Join the waitlist
        </Link>
      </div>
    </main>
  );
}
