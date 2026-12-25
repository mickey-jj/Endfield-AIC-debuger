package services.simulation.dense

import io.circe.{Decoder, DecodingFailure, Encoder}

/** 单条运输准入规则。
  *
  * itemIndex 为 -1 时不限制物品及数量。
  * limit 和 perWindowLimit 为负数时分别表示对应限制未启用。
  * storageIndexes 使用底层储藏索引，允许多个槽位引用同一储藏。
  */
final case class DenseTransportAdmissionRule(
    itemIndex: Int,
    limit: Int,
    perWindowLimit: Int,
    directDeposit: Boolean,
    storageIndexes: Vector[Int]
)

object DenseTransportAdmissionRule:

  given Decoder[DenseTransportAdmissionRule] =
    Decoder.instance { cursor =>
      val directDepositCursor = cursor.downField("directDeposit")

      for
        itemIndex <-
          if cursor.downField("itemIndex").succeeded then
            cursor.get[Int]("itemIndex")
          else cursor.get[Int]("item")

        limit <- cursor.get[Int]("limit")
        perWindowLimit <- cursor.get[Int]("perWindowLimit")

        directDeposit <-
          directDepositCursor.as[Boolean].orElse {
            directDepositCursor.as[Int].flatMap {
              case 0 => Right(false)
              case 1 => Right(true)
              case _ =>
                Left(
                  DecodingFailure(
                    "directDeposit must be a boolean or 0/1",
                    directDepositCursor.history
                  )
                )
            }
          }

        storageIndexes <- cursor.get[Vector[Int]]("storageIndexes")
      yield DenseTransportAdmissionRule(
        itemIndex,
        limit,
        perWindowLimit,
        directDeposit,
        storageIndexes
      )
    }

  given Encoder.AsObject[DenseTransportAdmissionRule] =
    Encoder.forProduct5(
      "itemIndex",
      "limit",
      "perWindowLimit",
      "directDeposit",
      "storageIndexes"
    )((rule: DenseTransportAdmissionRule) =>
      (
        rule.itemIndex,
        rule.limit,
        rule.perWindowLimit,
        rule.directDeposit,
        rule.storageIndexes
      )
    )
