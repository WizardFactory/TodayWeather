import { useParams } from "react-router-dom";
import { BellOff } from "lucide-react";
import { useApp } from "./context";
import { resolvePlace } from "./state";
import { PageTitle, Empty } from "./components";
import { t, useLanguage } from "./i18n";
import { placeName } from "./places";
import { AppLink } from "./navigation";
import { placePath, placeSegment } from "./addresses";
export default function Notifications() {
  useLanguage();
  const { locationId } = useParams();
  const { state, salt, addressSalt } = useApp();
  const place = resolvePlace(state, locationId, salt);
  if (!place)
    return (
      <Empty title={t("notifications.notFound")}>
        <AppLink to="/locations">{t("notifications.viewLocations")}</AppLink>
      </Empty>
    );
  return (
    <>
      <PageTitle
        title={t("notifications.title", { name: placeName(place) })}
        description={t("notifications.description")}
      />
      <section className="panel notification-status">
        <BellOff size={28} aria-hidden="true" />
        <div>
          <h2>{t("notifications.heading")}</h2>
          <p>{t("notifications.body")}</p>
          <AppLink
            className="button"
            to={placePath(placeSegment(state.places, addressSalt, place.id), "hourly")}
          >
            {t("common.viewWeather")}
          </AppLink>
        </div>
      </section>
    </>
  );
}
