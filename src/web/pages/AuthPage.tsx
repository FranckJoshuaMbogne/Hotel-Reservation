import type { FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { api } from "../api";
import { ErrorText, Field } from "../components/ui";
import { useAction } from "../hooks";

export function AuthPage({ mode, onSignedIn }: { mode: "login" | "signup"; onSignedIn: () => Promise<void> }) {
  const navigate = useNavigate();
  const { pending, error, run } = useAction();
  const signup = mode === "signup";
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      await api(`/auth/${mode}`, "POST", values);
      await onSignedIn();
      await navigate("/");
    });
  };
  return (
    <main className="narrow">
      <h1>{signup ? "Vos chambres, à jour depuis votre téléphone" : "Bon retour"}</h1>
      {signup && <p className="lead">Fini les chambres vendues deux fois. Gratuit pendant 6 mois.</p>}
      <form onSubmit={submit}>
        {signup && (
          <>
            <Field label="Votre nom" name="name" autoComplete="name" required maxLength={100} />
            <Field label="Téléphone" name="phone" type="tel" autoComplete="tel" required placeholder="6 99 00 00 00" />
          </>
        )}
        <Field label="E-mail" name="email" type="email" autoComplete="email" required />
        <Field label="Mot de passe" name="password" type="password" required minLength={signup ? 8 : undefined}
          autoComplete={signup ? "new-password" : "current-password"} hint={signup ? "8 caractères au minimum." : undefined} />
        <ErrorText>{error}</ErrorText>
        <button className="primary" disabled={pending}>
          {pending ? "Un instant…" : signup ? "Créer mon compte" : "Se connecter"}
        </button>
      </form>
      <p className="switch">
        {signup ? <>Déjà inscrit ? <Link to="/connexion">Se connecter</Link></>
          : <>Pas encore de compte ? <Link to="/inscription">Créer un compte</Link></>}
      </p>
    </main>
  );
}
