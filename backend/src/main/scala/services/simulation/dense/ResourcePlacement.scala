package services.simulation.dense

import io.circe.Json
import io.circe.syntax.*
import services.blueprint.objects.FactoryLayout

/** Editing-only resource markers are stripped before upstream topology compilation. */
private[simulation] object ResourcePlacement:
  val Vent = "aic_gas_vent"
  val Pump = "gas_pump_1"
  private val gases = Set("item_gas_inert","item_gas_xiranite")
  private val cores = Set("sp_hub_1","sp_sub_hub_1")
  private def field(j: Json, key: String) = j.hcursor.downField(key).focus.getOrElse(Json.Null)
  private def list(j: Json, key: String) = field(j,key).asArray.getOrElse(Vector.empty)
  private def str(j: Json, key: String) = field(j,key).asString.getOrElse("")
  private def number(j: Json, key: String) = field(j,key).asNumber.flatMap(_.toInt).getOrElse(0).toLong

  final case class Supply(id: String, item: String, rate: Int)
  final case class Prepared(document: Json, sources: Vector[Supply])

  def fromLegacy(doc: Json, layout: FactoryLayout): Json =
    val vents = layout.resourceNodes.filter(_.kind == "GasVent")
    val rates = layout.devices.flatMap(d => d.supplyRatePerMin.map(d.id -> _)).toMap
    val entities = field(doc,"entities").mapObject(_.toVector.foldLeft(io.circe.JsonObject.empty) {
      case (acc,(id,e)) =>
        val value = if str(e,"definitionId") != Pump then e else
          val config = field(e,"config").mapObject { obj =>
            val clean = obj.remove("channelRecipes")
            rates.get(id).fold(clean)(n => clean.add("supplyRatePerMin",n.asJson))
          }
          e.mapObject(_.add("config",config))
        acc.add(id,value)
    })
    vents.foldLeft(doc.mapObject(_.add("entities",entities))) { (d,node) =>
      val id = if field(d,"entities").hcursor.downField(node.id).succeeded then "vent-"+node.id else node.id
      val vent = Json.obj("id" -> id.asJson, "definitionId" -> Vent.asJson, "rotation" -> 0.asJson,
        "position" -> Json.obj("x" -> node.at.x.asJson,"y" -> (layout.height-1-node.at.y).asJson),
        "config" -> Json.obj("itemId" -> node.itemId.asJson,"ratePerMin" -> node.ratePerMin.asJson))
      d.mapObject(_.add("entityOrder",Json.fromValues(list(d,"entityOrder") :+ id.asJson))
        .add("entities",field(d,"entities").mapObject(_.add(id,vent))))
    }

  private final case class Part(id: String, data: Json, definition: Json):
    val kind = str(data,"definitionId")
    val config = field(data,"config")
    val x = number(field(data,"position"),"x")
    val y = number(field(data,"position"),"y")
    val angle = number(data,"rotation")
    val width = number(field(definition,"footprint"),if angle%180==0 then "width" else "height")
    val height = number(field(definition,"footprint"),if angle%180==0 then "height" else "width")
    val right = x+width
    val bottom = y+height
    def tags(t: String) = list(definition,"tags").contains(t.asJson)
    def rule(t: String) = list(definition,"placementBehaviors").find(b => str(b,"type")==t)
    def covers(a: Part) = x<=a.x && right>=a.right && y<=a.y && bottom>=a.bottom
    def gap(a: Part) = (math.max(a.x-right,x-a.right),math.max(a.y-bottom,y-a.bottom))
    def touches(a: Part) =
      val (dx,dy) = gap(a)
      (dx==0 && dy<0) || (dy==0 && dx<0)
    def backs(a: Part) =
      val edge = str(list(definition,"portGroups").flatMap(list(_,"ports")).headOption.getOrElse(Json.Null),"edge")
      val dir = (Vector("NORTH","EAST","SOUTH","WEST").indexOf(edge)+angle.toInt/90)%4
      touches(a) && (dir match
        case 0 => bottom==a.y
        case 1 => x==a.right
        case 2 => y==a.bottom
        case _ => right==a.x)
    def fits(base: Json): Boolean =
      list(base,"areas").exists { area =>
        val b = field(area,"bounds")
        val r = field(area,"outerRing")
        val left = number(b,"minX")
        val top = number(b,"minY")
        val end = number(b,"maxX")
        val low = number(b,"maxY")
        val allowed = field(definition,"placementWhitelist").asArray.forall(_.exists { w =>
          str(w,"baseId")==str(base,"id") && field(w,"areaIds").asArray.forall(_.contains(field(area,"id")))
        })
        val inside = x>=left && y>=top && right<=end && bottom<=low
        val outside = x>=left-number(r,"left") && y>=top-number(r,"top") &&
          right<=end+number(r,"right") && bottom<=low+number(r,"bottom")
        allowed && (if tags("InnerRingNotAllowed") then
          outside && (right<=left || x>=end || bottom<=top || y>=low)
        else inside || (outside && tags("OuterRingAllowed") && rule("cannot-be-placed-outside-base").isEmpty))
      }
    def allows(other: Part) =
      (kind==Pump && other.kind==Vent) ||
        (other.kind.endsWith("_1x1") && !kind.startsWith(other.kind.takeWhile(_!='_')+"_") &&
          rule("allow-"+other.kind.takeWhile(_!='_')+"-overlap").nonEmpty)

  private def check(base: Json, parts: Vector[Part], builtins: Vector[Part]): Option[String] =
    val all = parts ++ builtins
    val segments = all.filter(_.rule("must-connect-to-hub").nonEmpty)
    @scala.annotation.tailrec
    def grow(active: Set[Part]): Set[Part] =
      val more = segments.filter(e => !active(e) && active.exists(_.touches(e)))
      if more.isEmpty then active else grow(active ++ more)
    val live = grow(all.filter(_.kind=="log_hongs_bus_source").toSet)
    val bus = segments.filter(live)
    val indexed = all.flatMap(p => for
      x <- p.x until p.right
      y <- p.y until p.bottom
    yield (x,y) -> p).groupMap(_._1)(_._2)
    val limit = field(base,"facilityLimits").asObject.toVector.flatMap(_.toVector).collectFirst {
      case (id,n) if n.asNumber.flatMap(_.toInt).exists(parts.count(_.kind==id)>_) => s"$id 超出基地上限"
    }
    val faults = parts.iterator.flatMap { e =>
      val blocked = (e.x until e.right).exists(x => (e.y until e.bottom).exists(y =>
        indexed((x,y)).exists(p => p.id!=e.id && !e.allows(p) && !p.allows(e))))
      val near = e.rule("no-near-same-entity").exists { b =>
        parts.exists(p => p.kind==e.kind && p.id!=e.id && {
          val (dx,dy)=e.gap(p)
          math.max(dx,dy)<number(b,"range")
        })
      }
      Vector(
        Option.when(!e.fits(base))("基地、区域或内外圈不允许放置"),
        Option.when(blocked)("占格冲突"),
        Option.when(near)("同类设备距离不足"),
        Option.when(str(base,"tag")=="四号谷地" && Set("log_hongs_bus_source","log_hongs_bus")(e.kind))("应使用固定外环"),
        Option.when(e.rule("must-connect-to-hub").nonEmpty && !live(e))("存取线未接通源桩"),
        Option.when(e.rule("must-connect-to-hub-via-opposite-port-edge").nonEmpty && !(if e.kind=="unloader_1" then live.exists(e.backs) else bus.exists(e.backs)))(if e.kind=="unloader_1" then "背面须贴源桩或有效基段" else "背面须贴有效基段")
      ).flatten.map(s => e.id+" · "+s)
    }
    faults.nextOption().orElse(limit).orElse(Option.when(parts.count(e=>cores(e.kind))!=1)("每个基地必须有一个协议核心"))

  def prepare(catalog: Json, doc: Json, strict: Boolean): Either[String,Prepared] =
    val entities = field(doc,"entities")
    val order = list(doc,"entityOrder").flatMap(_.asString)
    if !strict && !order.exists(k => Set(Pump,Vent)(str(field(entities,k),"definitionId"))) then Right(Prepared(doc,Vector.empty))
    else
      val defs = list(catalog,"definitions").map(d=>str(d,"id")->d).toMap
      def part(id: String, e: Json) = Part(id,e,defs.getOrElse(str(e,"definitionId"),Json.Null))
      val base = list(catalog,"baseDefinitions").find(b => str(b,"id")==str(doc,"baseId")).getOrElse(Json.Null)
      val parts = order.map(id => part(id,field(entities,id)))
      val vents = parts.filter(_.kind==Vent)
      val builtins = list(base,"builtinEntities").map(e=>part(str(e,"id"),e))
      def rate(e: Part, key: String, default: Int) =
        e.config.hcursor.get[Option[Int]](key).map(_.getOrElse(default)).getOrElse(-1)
      val pumps = parts.filter(_.kind==Pump).map(p => p -> vents.filter(p.covers))
      val error = parts.collectFirst {
        case p if p.definition.isNull || p.id!=str(p.data,"id") => p.id+" · 未知或无效设备"
        case p if p.kind==Vent && !gases(str(p.config,"itemId")) => p.id+" · 无效气种"
        case p if p.kind==Vent && !(0 to 100000).contains(rate(p,"ratePerMin",20)) => p.id+" · 矿点产速无效"
        case p if p.kind==Pump && !(0 to 100000).contains(rate(p,"supplyRatePerMin",20)) => p.id+" · 泵速无效"
      }.orElse(if strict then check(base,parts,builtins) else None).orElse(pumps.collectFirst {
        case (p,vs) if vs.size>1 => p.id+" · 一台泵只能覆盖一个气矿"
        case (p,vs) if strict && vs.isEmpty => p.id+" · 未覆盖气矿"
      })
      error.toLeft {
        val supplies = pumps.flatMap { case (p,vs) => vs.headOption.map { v =>
          Supply(p.id,str(v.config,"itemId"),rate(p,"supplyRatePerMin",rate(v,"ratePerMin",20)))
        }}
        val physical = parts.filterNot(_.kind==Vent)
        val sanitized = physical.map { p =>
          p.id -> (if p.kind!=Pump then p.data else p.data.mapObject(_.add("config",Json.obj())))
        }
        Prepared(doc.mapObject(_.add("entityOrder",physical.map(_.id).asJson)
          .add("entities",Json.fromFields(sanitized))),supplies)
      }
