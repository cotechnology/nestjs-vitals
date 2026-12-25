import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('orders')
export class Order {
  @PrimaryGeneratedColumn({ type: 'integer' })
  public id!: number;

  @Column({ type: 'text' })
  public customer!: string;

  @Column({ type: 'integer' })
  public quantity!: number;
}
