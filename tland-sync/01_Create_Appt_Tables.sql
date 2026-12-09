/* =====================================================================
   ArcBest Dock Appointments -> TLand
   Run once in SSMS against TLand (APP02). Safe to run again: it only
   creates what is missing and replaces the procedure and view.

   Tables
     dbo.ApptSites          one row per location (Hwy 45 = 1)
     dbo.ApptAppointments   one row per load (booking), updated in place
     dbo.ApptHistory        every booking / status / edit / photo event
     dbo.ApptShipments      ArcBest shipment lines (mirror: deletes carry over)
     dbo.*_Stage            loading area used by Sync-Appointments.ps1
   Procedure
     dbo.usp_ApptSync_Merge stage -> tables (called by the script)
   View
     dbo.vApptLoads         loads + wait / door / on-site minutes + units
   All times are Central (Fort Smith) local time.
   ===================================================================== */
SET NOCOUNT ON;
GO

/* ---------- locations ---------- */
IF OBJECT_ID('dbo.ApptSites', 'U') IS NULL
CREATE TABLE dbo.ApptSites (
    SiteId        int            NOT NULL CONSTRAINT PK_ApptSites PRIMARY KEY,
    Code          nvarchar(20)   NULL,
    ShortName     nvarchar(40)   NULL,
    SiteName      nvarchar(80)   NULL,
    Address       nvarchar(160)  NULL,
    Active        bit            NOT NULL,
    DoorsIn       nvarchar(100)  NULL,
    DoorsOut      nvarchar(100)  NULL,
    DailyMaxIn    int            NULL,
    DailyMaxOut   int            NULL,
    IntervalMin   int            NULL,
    SyncedAt      datetime2(0)   NOT NULL CONSTRAINT DF_ApptSites_SyncedAt DEFAULT SYSDATETIME()
);
GO

/* ---------- loads ---------- */
IF OBJECT_ID('dbo.ApptAppointments', 'U') IS NULL
CREATE TABLE dbo.ApptAppointments (
    ApptId           bigint         NOT NULL CONSTRAINT PK_ApptAppointments PRIMARY KEY,
    SiteId           int            NOT NULL,
    ConfNo           nvarchar(12)   NOT NULL,
    Direction        varchar(3)     NOT NULL,          -- IN / OUT
    ApptStart        datetime2(0)   NOT NULL,          -- appointment time
    ApptDate         AS CAST(ApptStart AS date) PERSISTED,
    SlotMinutes      int            NULL,
    Status           varchar(12)    NOT NULL,          -- BOOKED ARRIVED AT_DOOR DONE NO_SHOW CANCELLED
    CarrierName      nvarchar(80)   NULL,              -- as booked (often the broker)
    ActualCarrier    nvarchar(80)   NULL,              -- trucking company recorded by LWH
    Scac             nvarchar(8)    NULL,
    RefNo            nvarchar(60)   NULL,              -- PO / BOL / SO
    RefNorm          nvarchar(60)   NULL,              -- matches ApptShipments.RefNorm
    TrailerType      nvarchar(40)   NULL,
    TrailerNo        nvarchar(30)   NULL,
    SealNo           nvarchar(40)   NULL,
    Door             nvarchar(10)   NULL,
    BookedBy         nvarchar(80)   NULL,              -- 'carrier' or the LWH user
    Notes            nvarchar(500)  NULL,
    TeamNotes        nvarchar(500)  NULL,
    CreatedAt        datetime2(0)   NULL,
    ArrivedAt        datetime2(0)   NULL,              -- checked in
    AtDoorAt         datetime2(0)   NULL,
    DoneAt           datetime2(0)   NULL,
    CancelledAt      datetime2(0)   NULL,
    CancelReason     nvarchar(200)  NULL,
    RescheduleCount  int            NULL,
    PhotoCount       int            NULL,
    HasDamage        bit            NULL,
    UpdatedAt        datetime2(0)   NULL,              -- last change in the app
    SyncedAt         datetime2(0)   NOT NULL CONSTRAINT DF_ApptAppointments_SyncedAt DEFAULT SYSDATETIME()
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ApptAppointments_Date' AND object_id = OBJECT_ID('dbo.ApptAppointments'))
    CREATE INDEX IX_ApptAppointments_Date ON dbo.ApptAppointments (ApptDate, SiteId, Direction) INCLUDE (Status);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ApptAppointments_RefNorm' AND object_id = OBJECT_ID('dbo.ApptAppointments'))
    CREATE INDEX IX_ApptAppointments_RefNorm ON dbo.ApptAppointments (RefNorm);
GO

/* ---------- event timeline ---------- */
IF OBJECT_ID('dbo.ApptHistory', 'U') IS NULL
CREATE TABLE dbo.ApptHistory (
    HistId     bigint         NOT NULL CONSTRAINT PK_ApptHistory PRIMARY KEY,
    ApptId     bigint         NOT NULL,
    Action     nvarchar(60)   NOT NULL,   -- booked, arrived, at_door, done, rescheduled, edited, cancelled, Photo added (...)
    Actor      nvarchar(80)   NULL,       -- 'carrier' or the LWH user
    EventAt    datetime2(0)   NOT NULL,
    Detail     nvarchar(max)  NULL        -- JSON (e.g. reschedule from/to, fields edited)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ApptHistory_Appt' AND object_id = OBJECT_ID('dbo.ApptHistory'))
    CREATE INDEX IX_ApptHistory_Appt ON dbo.ApptHistory (ApptId, EventAt);
GO

/* ---------- ArcBest shipment lines ---------- */
IF OBJECT_ID('dbo.ApptShipments', 'U') IS NULL
CREATE TABLE dbo.ApptShipments (
    ShipId      bigint          NOT NULL CONSTRAINT PK_ApptShipments PRIMARY KEY,
    RefNo       nvarchar(60)    NULL,
    RefNorm     nvarchar(60)    NULL,
    ShipDate    date            NULL,
    TrailerNo   nvarchar(30)    NULL,     -- ArcBest's REF column
    Origin      nvarchar(80)    NULL,
    Model       nvarchar(80)    NULL,
    Qty         decimal(12,2)   NULL,
    UploadedAt  datetime2(0)    NULL,
    FileName    nvarchar(200)   NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ApptShipments_RefNorm' AND object_id = OBJECT_ID('dbo.ApptShipments'))
    CREATE INDEX IX_ApptShipments_RefNorm ON dbo.ApptShipments (RefNorm) INCLUDE (Qty);
GO

/* ---------- stage tables (same shape, no keys) ---------- */
IF OBJECT_ID('dbo.ApptSites_Stage', 'U') IS NULL
    SELECT TOP 0 SiteId, Code, ShortName, SiteName, Address, Active, DoorsIn, DoorsOut, DailyMaxIn, DailyMaxOut, IntervalMin
    INTO dbo.ApptSites_Stage FROM dbo.ApptSites;
IF OBJECT_ID('dbo.ApptAppointments_Stage', 'U') IS NULL
    SELECT TOP 0 ApptId, SiteId, ConfNo, Direction, ApptStart, SlotMinutes, Status, CarrierName, ActualCarrier, Scac, RefNo, RefNorm,
           TrailerType, TrailerNo, SealNo, Door, BookedBy, Notes, TeamNotes, CreatedAt, ArrivedAt, AtDoorAt, DoneAt, CancelledAt,
           CancelReason, RescheduleCount, PhotoCount, HasDamage, UpdatedAt
    INTO dbo.ApptAppointments_Stage FROM dbo.ApptAppointments;
IF OBJECT_ID('dbo.ApptHistory_Stage', 'U') IS NULL
    SELECT TOP 0 HistId, ApptId, Action, Actor, EventAt, Detail INTO dbo.ApptHistory_Stage FROM dbo.ApptHistory;
IF OBJECT_ID('dbo.ApptShipments_Stage', 'U') IS NULL
    SELECT TOP 0 ShipId, RefNo, RefNorm, ShipDate, TrailerNo, Origin, Model, Qty, UploadedAt, FileName INTO dbo.ApptShipments_Stage FROM dbo.ApptShipments;
GO

/* ---------- merge: stage -> tables ---------- */
CREATE OR ALTER PROCEDURE dbo.usp_ApptSync_Merge
    @ShipmentsFull bit = 1          -- 1 = stage holds every shipment line, so lines missing from it were deleted in the app
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @now datetime2(0) = SYSDATETIME();

    BEGIN TRAN;

    MERGE dbo.ApptSites AS t
    USING dbo.ApptSites_Stage AS s ON t.SiteId = s.SiteId
    WHEN MATCHED THEN UPDATE SET Code = s.Code, ShortName = s.ShortName, SiteName = s.SiteName, Address = s.Address, Active = s.Active,
        DoorsIn = s.DoorsIn, DoorsOut = s.DoorsOut, DailyMaxIn = s.DailyMaxIn, DailyMaxOut = s.DailyMaxOut, IntervalMin = s.IntervalMin, SyncedAt = @now
    WHEN NOT MATCHED BY TARGET THEN INSERT (SiteId, Code, ShortName, SiteName, Address, Active, DoorsIn, DoorsOut, DailyMaxIn, DailyMaxOut, IntervalMin, SyncedAt)
        VALUES (s.SiteId, s.Code, s.ShortName, s.SiteName, s.Address, s.Active, s.DoorsIn, s.DoorsOut, s.DailyMaxIn, s.DailyMaxOut, s.IntervalMin, @now);

    MERGE dbo.ApptAppointments AS t
    USING dbo.ApptAppointments_Stage AS s ON t.ApptId = s.ApptId
    WHEN MATCHED THEN UPDATE SET
        SiteId = s.SiteId, ConfNo = s.ConfNo, Direction = s.Direction, ApptStart = s.ApptStart, SlotMinutes = s.SlotMinutes, Status = s.Status,
        CarrierName = s.CarrierName, ActualCarrier = s.ActualCarrier, Scac = s.Scac, RefNo = s.RefNo, RefNorm = s.RefNorm,
        TrailerType = s.TrailerType, TrailerNo = s.TrailerNo, SealNo = s.SealNo, Door = s.Door, BookedBy = s.BookedBy,
        Notes = s.Notes, TeamNotes = s.TeamNotes, CreatedAt = s.CreatedAt, ArrivedAt = s.ArrivedAt, AtDoorAt = s.AtDoorAt,
        DoneAt = s.DoneAt, CancelledAt = s.CancelledAt, CancelReason = s.CancelReason, RescheduleCount = s.RescheduleCount,
        PhotoCount = s.PhotoCount, HasDamage = s.HasDamage, UpdatedAt = s.UpdatedAt, SyncedAt = @now
    WHEN NOT MATCHED BY TARGET THEN INSERT (ApptId, SiteId, ConfNo, Direction, ApptStart, SlotMinutes, Status, CarrierName, ActualCarrier, Scac,
        RefNo, RefNorm, TrailerType, TrailerNo, SealNo, Door, BookedBy, Notes, TeamNotes, CreatedAt, ArrivedAt, AtDoorAt, DoneAt,
        CancelledAt, CancelReason, RescheduleCount, PhotoCount, HasDamage, UpdatedAt, SyncedAt)
        VALUES (s.ApptId, s.SiteId, s.ConfNo, s.Direction, s.ApptStart, s.SlotMinutes, s.Status, s.CarrierName, s.ActualCarrier, s.Scac,
        s.RefNo, s.RefNorm, s.TrailerType, s.TrailerNo, s.SealNo, s.Door, s.BookedBy, s.Notes, s.TeamNotes, s.CreatedAt, s.ArrivedAt, s.AtDoorAt, s.DoneAt,
        s.CancelledAt, s.CancelReason, s.RescheduleCount, s.PhotoCount, s.HasDamage, s.UpdatedAt, @now);

    -- history never changes once written: insert new events only
    INSERT dbo.ApptHistory (HistId, ApptId, Action, Actor, EventAt, Detail)
    SELECT s.HistId, s.ApptId, s.Action, s.Actor, s.EventAt, s.Detail
    FROM dbo.ApptHistory_Stage s
    WHERE NOT EXISTS (SELECT 1 FROM dbo.ApptHistory h WHERE h.HistId = s.HistId);

    IF @ShipmentsFull = 1
        MERGE dbo.ApptShipments AS t
        USING dbo.ApptShipments_Stage AS s ON t.ShipId = s.ShipId
        WHEN MATCHED THEN UPDATE SET RefNo = s.RefNo, RefNorm = s.RefNorm, ShipDate = s.ShipDate, TrailerNo = s.TrailerNo, Origin = s.Origin,
            Model = s.Model, Qty = s.Qty, UploadedAt = s.UploadedAt, FileName = s.FileName
        WHEN NOT MATCHED BY TARGET THEN INSERT (ShipId, RefNo, RefNorm, ShipDate, TrailerNo, Origin, Model, Qty, UploadedAt, FileName)
            VALUES (s.ShipId, s.RefNo, s.RefNorm, s.ShipDate, s.TrailerNo, s.Origin, s.Model, s.Qty, s.UploadedAt, s.FileName)
        WHEN NOT MATCHED BY SOURCE THEN DELETE;

    TRUNCATE TABLE dbo.ApptSites_Stage;
    TRUNCATE TABLE dbo.ApptAppointments_Stage;
    TRUNCATE TABLE dbo.ApptHistory_Stage;
    TRUNCATE TABLE dbo.ApptShipments_Stage;

    COMMIT;

    SELECT (SELECT COUNT(*) FROM dbo.ApptAppointments) AS Loads,
           (SELECT COUNT(*) FROM dbo.ApptHistory)      AS Events,
           (SELECT COUNT(*) FROM dbo.ApptShipments)    AS ShipmentLines;
END
GO

/* ---------- reporting view ---------- */
CREATE OR ALTER VIEW dbo.vApptLoads
AS
SELECT
    a.ApptId, a.ConfNo, a.SiteId, s.ShortName AS Location,
    a.ApptDate, a.ApptStart, a.Direction,
    CASE a.Direction WHEN 'IN' THEN 'Inbound' ELSE 'Outbound' END AS DirectionName,
    a.Status,
    CASE WHEN a.Status IN ('CANCELLED') THEN 0 ELSE 1 END AS IsLive,
    a.CarrierName, a.ActualCarrier,
    COALESCE(a.ActualCarrier, a.CarrierName) AS TruckingCompany,
    a.RefNo, a.RefNorm, a.TrailerType, a.TrailerNo, a.SealNo, a.Door, a.BookedBy,
    a.CreatedAt, a.ArrivedAt, a.AtDoorAt, a.DoneAt, a.CancelledAt, a.CancelReason,
    a.RescheduleCount, a.PhotoCount, a.HasDamage, a.Notes, a.TeamNotes,
    DATEDIFF(hour, a.CreatedAt, a.ApptStart)                       AS BookedHoursAhead,
    DATEDIFF(minute, a.ApptStart, a.ArrivedAt)                     AS ArrivedVsApptMin,   -- negative = early
    CASE WHEN a.ArrivedAt IS NULL THEN NULL
         WHEN DATEDIFF(minute, a.ApptStart, a.ArrivedAt) > 30 THEN 1 ELSE 0 END AS ArrivedLate30,
    DATEDIFF(minute, a.ArrivedAt, a.AtDoorAt)                      AS WaitForDoorMin,     -- check-in to door
    DATEDIFF(minute, a.AtDoorAt, a.DoneAt)                         AS AtDoorMin,          -- load / unload time
    DATEDIFF(minute, a.ArrivedAt, a.DoneAt)                        AS OnSiteMin,          -- check-in to done
    sh.ShipLines, sh.Units
FROM dbo.ApptAppointments a
LEFT JOIN dbo.ApptSites s ON s.SiteId = a.SiteId
OUTER APPLY (SELECT COUNT(*) AS ShipLines, SUM(x.Qty) AS Units
             FROM dbo.ApptShipments x WHERE x.RefNorm = a.RefNorm AND a.Direction = 'IN') sh;
GO

/* quick check
SELECT ApptDate, DirectionName, COUNT(*) Loads, SUM(CASE WHEN Status='DONE' THEN 1 ELSE 0 END) Done,
       AVG(WaitForDoorMin) AvgWait, AVG(AtDoorMin) AvgAtDoor, SUM(Units) Units
FROM dbo.vApptLoads WHERE IsLive = 1 GROUP BY ApptDate, DirectionName ORDER BY ApptDate DESC, DirectionName;
*/
