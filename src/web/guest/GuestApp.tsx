import { BrowserRouter, Route, Routes, useParams } from "react-router";
import "./guest.css";
import { BookPage } from "./BookPage";
import { StayPage } from "./StayPage";

export default function GuestApp() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/r/:slug" element={<Book />} />
        <Route path="/sejour/:token" element={<Stay />} />
        <Route path="*" element={<main className="narrow"><h1>Page introuvable</h1><p>Vérifiez le lien reçu.</p></main>} />
      </Routes>
    </BrowserRouter>
  );
}

const Book = () => <BookPage slug={useParams().slug!} />;
const Stay = () => <StayPage token={useParams().token!} />;
