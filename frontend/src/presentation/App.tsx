import { Navigate, RouterProvider, type RouteObject, type RouterProviderProps } from "react-router";
import { ConnexionPage } from "./pages/ConnexionPage";
import { ErrorPage } from "./pages/ErrorPage";
import { MissionPage } from "./pages/MissionPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { ServicesContext, type AppServices } from "./services";

export const routes: RouteObject[] = [
  {
    errorElement: <ErrorPage />,
    children: [
      // Pas encore de page d'accueil dans la nouvelle interface.
      { path: "/", element: <Navigate to="/missions/initiation" replace /> },
      { path: "/connexion", element: <ConnexionPage /> },
      { path: "/missions/:id", element: <MissionPage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];

export function App({ services, router }: { services: AppServices; router: RouterProviderProps["router"] }) {
  return (
    <ServicesContext value={services}>
      <RouterProvider router={router} />
    </ServicesContext>
  );
}
